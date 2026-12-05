import {
  initialize,
  getCurrentUser,
  signInWithEmail,
  verifyEmailOTP,
  sendUserOperation,
  signOut,
} from '@coinbase/cdp-core';
import type { Operation } from '../../../src/store.js';

type View = Operation & { project_id: string; use_paymaster: boolean };
const token = location.hash.slice(1);
history.replaceState(null, '', '/');
const element = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const message = (text: string) => {
  element('status').textContent = text;
};
const percent = (ratio: string | null) => {
  if (ratio === null) return 'unavailable';
  const [whole = '0', fraction = ''] = ratio.split('.');
  const hundredths = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0').slice(0, 4));
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, '0')}%`;
};
let view: View,
  flowId: string | undefined,
  sending = false;
async function api(path: string, data?: Record<string, unknown>): Promise<View> {
  const response = await fetch(path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store',
    credentials: 'omit',
  });
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      typeof body.error === 'string'
        ? body.error
        : (body.error?.message ?? 'Local request refused.'),
    );
  return body;
}
async function identity() {
  const user = await getCurrentUser();
  const accounts =
    user?.evmSmartAccountObjects?.map((a) => a.address) ?? user?.evmSmartAccounts ?? [];
  const owns = accounts.some((a) => a.toLowerCase() === view.plan.account.toLowerCase());
  element<HTMLButtonElement>('approve').disabled = !owns || sending;
  element('identity').textContent = owns
    ? 'Signed in with the configured smart account.'
    : 'Sign in with the email that owns the configured smart account.';
  return owns;
}
async function run(fn: () => Promise<void>) {
  try {
    await fn();
  } catch {
    message(
      'Wallet request failed. Check your CDP configuration, session and connection. Provider details are omitted to protect credentials.',
    );
  }
}
element<HTMLFormElement>('email-form').onsubmit = (event) => {
  event.preventDefault();
  void run(async () => {
    flowId = (await signInWithEmail({ email: element<HTMLInputElement>('email').value.trim() }))
      .flowId;
    message('Check your email for the verification code.');
  });
};
element<HTMLFormElement>('otp-form').onsubmit = (event) => {
  event.preventDefault();
  void run(async () => {
    if (!flowId) throw new Error();
    await verifyEmailOTP({ flowId, otp: element<HTMLInputElement>('otp').value.trim() });
    element<HTMLInputElement>('otp').value = '';
    flowId = undefined;
    await identity();
    message('Review every flow and call before signing.');
  });
};
element('disconnect').onclick = () =>
  void run(async () => {
    await signOut();
    await identity();
  });
element('cancel').onclick = () =>
  void run(async () => {
    await api('/cancel', { plan_id: view.plan.plan_id });
    message('Cancelled. You can close this page.');
    element<HTMLButtonElement>('approve').disabled = true;
  });
element('approve').onclick = (event) => {
  if (!event.isTrusted || sending) return;
  void run(async () => {
    if (!(await identity())) return;
    if (element<HTMLInputElement>('check').value !== view.plan.plan_id.slice(-8)) {
      message('Type the last eight characters of the plan ID to confirm your review.');
      return;
    }
    sending = true;
    element<HTMLButtonElement>('approve').disabled = true;
    element<HTMLButtonElement>('cancel').disabled = true;
    let begun = false;
    try {
      const current = await api('/begin', { plan_id: view.plan.plan_id });
      begun = true;
      message('Submitting once. Keep this page open.');
      const calls = current.plan.calls.map((c) => ({
        to: c.to,
        value: BigInt(c.value),
        data: c.data,
        overrideGasLimit: current.simulation!.gas_limit_override,
      }));
      const sent = await sendUserOperation({
        evmSmartAccount: current.plan.account,
        network: 'base',
        calls,
        useCdpPaymaster: view.use_paymaster,
        idempotencyKey: current.attempt_key!,
      });
      // Display recovery evidence BEFORE the callback; it survives a failed localhost response.
      message(`Submitted: ${sent.userOperationHash}. Save this hash. Checking the local record…`);
      try {
        await api('/submitted', {
          plan_id: view.plan.plan_id,
          user_op_hash: sent.userOperationHash,
        });
        message(
          `Submitted: ${sent.userOperationHash}. Run morpho-direct confirm ${view.plan.plan_id}. Submission is not confirmation.`,
        );
      } catch {
        message(
          `Save this user operation hash: ${sent.userOperationHash}. Local callback failed. Run confirm --user-op with this hash. Do not sign again.`,
        );
      }
    } catch (error) {
      if (begun) {
        await api('/unknown', { plan_id: view.plan.plan_id }).catch(() => {});
        message(
          'Submission outcome is unknown. Check wallet history and run confirm; do not sign again.',
        );
      } else {
        message(error instanceof Error ? error.message : 'Local validation refused the plan.');
      }
    }
  });
};
void run(async () => {
  view = await api('/plan');
  element('plan-id').textContent = view.plan.plan_id;
  element('account').textContent = view.plan.account;
  element('action').textContent = `${view.plan.intent.action} · ${view.plan.market} · Base`;
  element('projection').textContent =
    `LTV (approx.): ${percent(view.plan.projection.ltv_before)} → ${percent(view.plan.projection.ltv_after)} · Liquidation LTV: ${percent(view.plan.projection.lltv)} · Liquidation price: ${view.plan.projection.liquidation_price_after ?? 'unavailable'} USDC`;
  for (const f of view.plan.flows) {
    const li = document.createElement('li');
    li.textContent = `${f.amount} ${f.asset}: ${f.from} → ${f.to}`;
    element('flows').append(li);
  }
  element('warnings').textContent = view.plan.warnings.join('\n');
  element('calls').textContent = JSON.stringify(view.plan.calls, null, 2);
  element('expires').textContent =
    `Expires: ${view.plan.expires_at}. Current checks and simulation repeat when you approve.`;
  element('suffix').textContent = view.plan.plan_id.slice(-8);
  await initialize({ projectId: view.project_id, disableAnalytics: true });
  await identity();
  message('Ready for your review.');
});
