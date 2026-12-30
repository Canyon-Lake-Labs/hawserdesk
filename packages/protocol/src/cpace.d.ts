export class CpaceHandshake {
  constructor(password: string, sid: string, role: 'initiator' | 'responder');
  publicShareHex(): string;
  finish(peerShare: string): this;
  sharedKey(): Uint8Array | null;
  localConfirmationTagHex(): string;
  verifyPeerTag(tag: string): boolean;
  wipe(): void;
}
