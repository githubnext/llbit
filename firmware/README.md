# CODAL image for BBC micro:bit V2

`codal-v2.elf` is the only firmware input to llbit. It is a stripped ARM
ELF32 for the nRF52833, including the vector table, CODAL, a small native
interface, initial RAM contents, and UICR data. It contains neither PXT nor a
Bluetooth SoftDevice. `main.cpp` and `codal.json` document the native part of
this **already compiled** image for audit; llbit never reads or builds them.

The image was prepared with the [microbit-v2-samples v0.3.0](https://github.com/lancaster-university/microbit-v2-samples/tree/v0.3.0)
build scaffold, using `main.cpp` as the sole application source and
[codal-microbit-v2 v0.3.5](https://github.com/lancaster-university/codal-microbit-v2/tree/v0.3.5)
with its [locked libraries](https://github.com/lancaster-university/codal-microbit-v2/blob/v0.3.5/target-locked.json).
Build provenance: source archives without Git metadata, Ubuntu 24.04 arm64,
Arm GNU 13.2.1, CMake 3.28.3 `MinSizeRel`, `--strip-all`.
See [third-party notices](NOTICES.txt). The firmware is for Nordic hardware only.

## LLBITV1

At startup the firmware initializes the board, calls the Thumb entry if
the slot starts with the expected frame instruction, then releases the fiber
on return. No callbacks or application pointers are retained.

The read-only export table begins with `LLBITV1\0`, then these little-endian
32-bit words:

| Offset | Contents |
| --- | --- |
| 8 | Application flash address (`0x20000`) |
| 12 | Slot capacity in bytes (`256`) |
| 16 onward | Thumb function pointers, in [call order](../src/makecode.ts) |

Calls follow the Arm procedure call standard. The trusted prologue saves
`r3`–`r7` and `lr` (24 bytes, preserving 8-byte alignment) and puts the address
of the first pointer in `r7`. The only non-scalar argument is an aligned
NUL-terminated flash string of up to 32 printable ASCII bytes. Both sides
bound it. The entry check is **not** a device-side verifier; only flash images
from a trusted build.
