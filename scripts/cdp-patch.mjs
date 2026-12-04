const NEEDLE = 'value: String(e.value ?? 0n),\n          data: e.data ?? "0x"';
export const CDP_VERSION = '0.0.133';
export function patchGasOverride(code, version) {
  if (version !== CDP_VERSION)
    throw new Error('Review gas override forwarding before upgrading CDP.');
  if (code.split(NEEDLE).length !== 2)
    throw new Error('CDP call mapping changed or is ambiguous; refusing the browser build.');
  return code.replace(
    NEEDLE,
    `${NEEDLE},\n          ...(e.overrideGasLimit ? { overrideGasLimit: String(e.overrideGasLimit) } : {})`,
  );
}
