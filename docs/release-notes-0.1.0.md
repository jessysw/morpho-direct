# Version 0.1.0 publication record

Both npm packages were uploaded on 2026-12-05 from commit `a8d9901`. The clean registry install check then caught a documentation error: the dotted `npm pkg set` path split `@solana/web3.js` into nested keys and failed to apply the required Jayson override. The adapter refused assembly as designed. The draft GitHub release was not made public.

Use the corrected bracketed command in the [current installation instructions](../README.md#install). Version 0.1.1 corrects the package READMEs and tests that exact command; it preserves the previously verified runtime. Version 0.1.0 is retained as immutable registry history.
