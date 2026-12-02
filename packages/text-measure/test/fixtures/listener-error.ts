// A throwing onBackendChange listener (and a throwing internal switch hook) must not
// crash the host or stop the other listeners. Fresh process; the test reads stderr.

import { Data, Effect } from "effect";

const core = await import("../../src/index.ts");
const { onBackendSwitchInternal } = await import("../../src/backend.ts");
const { useHarfBuzz } = await import("../../src/headless.ts");

class CallbackFailure extends Data.TaggedError("CallbackFailure")<{ readonly message: string }> {}

/** A callback that throws, like a broken host listener: Effect.runSync throws the typed failure. */
const failing = (message: string) => (): void => Effect.runSync(Effect.fail(new CallbackFailure({ message })));

onBackendSwitchInternal(failing("hook failure"));
core.onBackendChange(failing("listener failure"));
let calls = 0;
core.onBackendChange(() => calls++);
await useHarfBuzz();
await new Promise((resolve) => setTimeout(resolve, 20));
console.log(JSON.stringify({ calls, backend: core.activeBackend().name }));

export {};
