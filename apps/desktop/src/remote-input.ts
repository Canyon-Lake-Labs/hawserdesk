// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Helper side: turn pointer and keyboard events on the remote picture into
// input messages. Positions are fractions of the remote screen.
import type { InputMsg } from './net';

export function attachRemoteInput(stage: HTMLElement, video: HTMLVideoElement, send: (e: InputMsg) => void) {
  let on = false;
  let swap = false;
  let move: { x: number; y: number } | null = null;
  let wheel = 0, wheelX = 0;
  const keys = new Map<string, string>(); // physical code -> key sent on press
  const buttons = new Set<number>();

  // Position inside the letterboxed picture, or null when on the black bars.
  function at(e: MouseEvent, clamp = false): { x: number; y: number } | null {
    const r = video.getBoundingClientRect();
    if (!video.videoWidth) return null;
    const scale = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
    const w = video.videoWidth * scale, h = video.videoHeight * scale;
    const x = (e.clientX - r.left - (r.width - w) / 2) / w;
    const y = (e.clientY - r.top - (r.height - h) / 2) / h;
    if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  }

  function release(): void {
    for (const key of keys.values()) send({ k: 'key', key, down: false });
    for (const b of buttons) send({ k: 'button', b, down: false });
    keys.clear();
    buttons.clear();
  }

  stage.addEventListener('pointermove', e => {
    if (!on) return;
    const first = !move;
    move = at(e, buttons.size > 0);
    if (first && move) requestAnimationFrame(() => { if (on && move) send({ k: 'move', ...move }); move = null; });
  });
  stage.addEventListener('pointerdown', e => {
    const p = on ? at(e) : null;
    if (!p || e.button > 2) return;
    e.preventDefault();
    stage.focus();
    stage.setPointerCapture(e.pointerId);
    buttons.add(e.button);
    send({ k: 'move', ...p });
    send({ k: 'button', b: e.button, down: true });
  });
  stage.addEventListener('pointerup', e => {
    if (!buttons.delete(e.button)) return;
    const p = at(e, true);
    if (p) send({ k: 'move', ...p });
    send({ k: 'button', b: e.button, down: false });
  });
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('contextmenu', e => { if (on) e.preventDefault(); });
  stage.addEventListener('wheel', e => {
    if (!on) return;
    e.preventDefault();
    // Accumulate trackpad pixels into wheel notches.
    const unit = e.deltaMode === 0 ? 100 : e.deltaMode === 1 ? 3 : 1;
    wheel += e.deltaY / unit;
    wheelX += e.deltaX / unit;
    const dy = Math.trunc(wheel), dx = Math.trunc(wheelX);
    wheel -= dy;
    wheelX -= dx;
    if (dx || dy) send({ k: 'wheel', dx, dy });
  }, { passive: false });
  stage.addEventListener('keydown', e => {
    // The emergency shortcut always stays local.
    if (!on || (e.ctrlKey && e.altKey && e.shiftKey && e.code === 'KeyK')) return;
    e.preventDefault();
    const swapped = swap && (e.key === 'Control' ? 'Meta' : e.key === 'Meta' ? 'Control' : '');
    const key = keys.get(e.code) ?? (swapped || e.key);
    keys.set(e.code, key);
    send({ k: 'key', key, down: true });
  });
  stage.addEventListener('keyup', e => {
    const key = keys.get(e.code);
    if (key === undefined) return;
    e.preventDefault();
    keys.delete(e.code);
    send({ k: 'key', key, down: false });
  });
  stage.addEventListener('blur', release);

  return {
    enable(value: boolean): void {
      if (!value) release();
      on = value;
      stage.classList.toggle('controlling', value);
    },
    swapModifiers(value: boolean): void { release(); swap = value; },
    type(text: string): void { if (on && text) send({ k: 'text', text: text.slice(0, 5000) }); },
    combo(names: string[]): void {
      if (!on) return;
      for (const key of names) send({ k: 'key', key, down: true });
      for (const key of [...names].reverse()) send({ k: 'key', key, down: false });
    },
  };
}
