import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { describe, it, expect } from 'vitest';

const require = createRequire(new URL('../packages/cdp/package.json', import.meta.url));
const sdkRoot = dirname(require.resolve('@coinbase/cdp-core/package.json'));
const sdkModule = (name) => import(pathToFileURL(join(sdkRoot, 'dist/esm', name)).href);

describe('unmodified CDP SDK transport', () => {
  it('forwards distinct gas overrides and idempotency through the actual serialized request', async () => {
    expect(JSON.parse(await readFile(join(sdkRoot, 'package.json'), 'utf8')).version).toBe(
      '0.0.134',
    );
    const { default: axios } = await import('axios');
    const savedAdapter = axios.defaults.adapter;
    const requests = [];
    axios.defaults.adapter = async (request) => {
      requests.push(request);
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config: request,
        data: { userOpHash: `0x${'ab'.repeat(32)}` },
      };
    };
    try {
      const { configureCdpApiClient } = await import('@coinbase/cdp-api-client');
      const { setConfig, setCoreAuthManager } = await sdkModule('index.web84.js');
      const { sendUserOperation } = await sdkModule('index.web37.js');
      const account = `0x${'11'.repeat(20)}`;
      setConfig({ projectId: 'test-project', useMock: false, disableAnalytics: true });
      setCoreAuthManager({
        isSignedIn: async () => true,
        getUser: () => ({ userId: 'synthetic-user', evmSmartAccounts: [account] }),
        getWalletSecretId: async () => 'synthetic-wallet-secret',
      });
      configureCdpApiClient({ basePath: 'https://transport.invalid' });
      const result = await sendUserOperation({
        evmSmartAccount: account,
        network: 'base',
        useCdpPaymaster: false,
        idempotencyKey: '00000000-0000-4000-8000-000000000001',
        calls: [
          { to: account, value: 7n, data: '0x1234', overrideGasLimit: '234567' },
          { to: account, value: 0n, data: '0xabcd', overrideGasLimit: '345678' },
          { to: account, value: 0n, data: '0x' },
        ],
      });
      expect(result.userOperationHash).toBe(`0x${'ab'.repeat(32)}`);
      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe(
        `/v2/embedded-wallet-api/end-users/synthetic-user/evm/smart-accounts/${account}/send`,
      );
      expect(requests[0].headers.get('X-Idempotency-Key')).toBe(
        '00000000-0000-4000-8000-000000000001',
      );
      expect(JSON.parse(requests[0].data).calls).toEqual([
        { to: account, value: '7', data: '0x1234', overrideGasLimit: '234567' },
        { to: account, value: '0', data: '0xabcd', overrideGasLimit: '345678' },
        { to: account, value: '0', data: '0x' },
      ]);
    } finally {
      axios.defaults.adapter = savedAdapter;
    }
  });
});
