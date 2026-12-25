# llbit

Describe a BBC micro:bit **V2** program in English. A model writes ARM Thumb
assembly directly. A small TypeScript checker either returns a diagnostic to the
model or assembles a program of **at most 256 bytes**, including its call frame
and string literals. The board resolves calls through a table in precompiled
CODAL firmware.

No `npm install`, C compiler, external assembler, PXT, or MakeCode runtime.
Use Node **22.18+** with built-in TypeScript support. The only binary input is
the [bundled CODAL image](firmware/README.md).

## Try it offline

```sh
node llbit.ts check examples/heart.s
node llbit.ts build examples/heart.s -o heart.hex
```

Copy `heart.hex` to the V2's `MICROBIT` drive. Hold A to show a heart;
release it to clear the screen. The application is 40 bytes. The HEX also
contains 67,752 bytes of firmware and board configuration, not counted against
the application limit. This is a V2-only Intel HEX, not a Universal Hex.

## From natural language

Point `ask` at a model you already have. For a local Chat Completions server:

```sh
export LLBIT_MODEL='your-model-name'
export LLBIT_ENDPOINT='http://127.0.0.1:11434/v1/chat/completions'
node llbit.ts ask "Forever toggle the center LED every half second" -o blink.hex
```

The endpoint above is the default. `LLBIT_API_KEY` is optional. Only `ask`
contacts the model. It sends the instruction set, request, and any rejected
proposals and diagnostics, not the firmware or project files. The model gets
three attempts total. On success, inspect `blink.s` before flashing `blink.hex`.
The checker enforces safety constraints, not that the model understood the request.

With an existing coding agent instead of a model server, have it run
`node llbit.ts prompt "your request"`, write the returned task's assembly to
`program.s`, and fix any `node llbit.ts check program.s` errors before running
`node llbit.ts build program.s`. Both `check` and `build` also accept `-` for
stdin. For an in-process agent, [generate](src/agent.ts) takes a request and
an async chat callback and runs the same repair loop.

## Assembly contract

```asm
again:
    movs r0, #2
    movs r1, #2
    bl led.toggle
    movw r0, #500
    bl basic.pause
    b again
```

This is a 26-byte program. `node llbit.ts prompt` prints the complete allowed
instruction set and [MakeCode vocabulary](src/makecode.ts), including argument
ranges. Names are familiar; this is not a full MakeCode implementation.

- `r0`–`r2` carry arguments in order. A result, if any, replaces `r0`.
  Calls invalidate other values in `r0`–`r3`. Keep counters in `r4`–`r6`.
- Use `cmp` immediately before a conditional branch. Implement **forever**
  with a local branch and **button is pressed** with polling. Every path
  around a loop must yield through `basic.pause` or `basic.showIcon`.
  Fall off the end to release the application fiber.
- `adr r0, "GO"` names an immutable text literal for `basic.showString`.
  It cannot be used as an integer or modified. See [count.s](examples/count.s).
- The checker tracks initialization, text versus signed integer ranges, and
  call clobbers across control flow. It rejects programs it cannot prove safe.
  There are no user loads, stores, directives, stack operations, or raw
  branch addresses. The trusted emitter owns the stack frame and `r7`.

## Runtime linking

The TypeScript [loader](src/codal.ts) checks the firmware digest, reads the
ELF load segments and finds the `LLBITV1` export table and application slot.
It emits a separate application segment, leaving CODAL unchanged. A symbolic
`bl led.toggle` becomes `ldr r3, [r7, #28]` then `blx r3`: four bytes, the
size of a direct `bl`, but the target is read from flash **on each call**.
The checker treats the pair as one instruction; branches cannot enter its
second half. There is no source-language AST or interpreter on the device.

This is a checked assembly subset, not hardware isolation. The TypeScript
toolchain and the pinned firmware are trusted; editing the HEX bypasses the
checker. Run `node --test test/*.test.ts` for the offline tests.
