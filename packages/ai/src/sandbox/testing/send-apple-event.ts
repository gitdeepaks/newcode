// Sends one Apple Event straight through CoreServices, the way any program
// can, without osascript. The event (`nwcd`/`ping`) means nothing to anyone,
// and macOS is told never to show a consent dialog for it.
//
// Usage: bun send-apple-event.ts <pid>. Prints what happened, as a number:
// the error the system or the target answered, or 0.
import { dlopen, FFIType, ptr } from "bun:ffi";

const { symbols } = dlopen(
  "/System/Library/Frameworks/CoreServices.framework/CoreServices",
  {
    AECreateDesc: {
      args: [FFIType.u32, FFIType.ptr, FFIType.i64, FFIType.ptr],
      returns: FFIType.i16,
    },
    AECreateAppleEvent: {
      args: [
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
        FFIType.i16,
        FFIType.i32,
        FFIType.ptr,
      ],
      returns: FFIType.i16,
    },
    AESendMessage: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.i32, FFIType.i64],
      returns: FFIType.i32,
    },
    AEGetParamPtr: {
      args: [
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.i64,
        FFIType.ptr,
      ],
      returns: FFIType.i16,
    },
  },
);

const code = (name: string) =>
  [...name].reduce((sum, char) => sum * 256 + char.charCodeAt(0), 0);

const WAIT_REPLY = 0x3;
const NEVER_INTERACT = 0x10;
const NO_CONSENT_DIALOG = 0x20000;
const AUTO_RETURN_ID = -1;

const pid = new Int32Array([Number(process.argv[2])]);
// An AEDesc is a type and a pointer: 16 bytes.
const target = new Uint8Array(16);
const event = new Uint8Array(16);
const reply = new Uint8Array(16);

symbols.AECreateDesc(code("kpid"), ptr(pid), 4, ptr(target));
symbols.AECreateAppleEvent(
  code("nwcd"),
  code("ping"),
  ptr(target),
  AUTO_RETURN_ID,
  0,
  ptr(event),
);
const sent = symbols.AESendMessage(
  ptr(event),
  ptr(reply),
  WAIT_REPLY | NEVER_INTERACT | NO_CONSENT_DIALOG,
  // Ticks: two seconds.
  120,
);
if (sent !== 0) {
  console.log(sent);
} else {
  // Delivered: the target, or the consent check, answers in the reply.
  const error = new Int32Array(1);
  const found = symbols.AEGetParamPtr(
    ptr(reply),
    code("errn"),
    code("long"),
    ptr(new Uint32Array(1)),
    ptr(error),
    4,
    ptr(new BigInt64Array(1)),
  );
  console.log(found === 0 ? error[0] : 0);
}
