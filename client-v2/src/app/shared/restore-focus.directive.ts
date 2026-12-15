import { Directive, effect, inject, input } from '@angular/core';
import { DOCUMENT } from '@angular/common';

/** appRestoreFocus — return keyboard focus to the element that opened a dialog once it
 *  closes. PrimeNG's `p-dialog` focuses INTO itself on show (`focusOnShow`) but never
 *  restores focus to the opener on hide (`onAfterLeave`/`onContainerDestroy` do no focus
 *  restore), so closing a Quick View left focus on a now-removed node — keyboard focus
 *  "lost somewhere in the dialog even though it's gone" (Liam 2026-12-15).
 *
 *  Bind the dialog's OWN visibility, e.g. `[appRestoreFocus]="!!item()"`. The rising edge
 *  captures `document.activeElement` — still the opener, because PrimeNG focuses the dialog
 *  only at enter-animation end, long after this effect runs in the same CD flush. The
 *  falling edge returns focus to that opener (if still in the DOM) after teardown. Reusable:
 *  drop it on any host-driven `p-dialog` (e.g. app-modal with `[appRestoreFocus]="open()"`). */
@Directive({ selector: '[appRestoreFocus]' })
export class RestoreFocusDirective {
  /** The dialog's visibility — true while open. */
  readonly appRestoreFocus = input<boolean>(false);
  private readonly doc = inject(DOCUMENT);
  private opener: HTMLElement | null = null;
  private wasOpen = false;

  constructor() {
    effect(() => {
      const open = this.appRestoreFocus();
      if (open && !this.wasOpen) {
        // Rising edge — remember who opened us (the focused card/button), ignoring body.
        const el = this.doc.activeElement;
        this.opener = el instanceof HTMLElement && el !== this.doc.body ? el : null;
      } else if (!open && this.wasOpen) {
        // Falling edge — restore after PrimeNG tears the dialog (and its focus) down.
        const el = this.opener;
        this.opener = null;
        if (el) setTimeout(() => { if (el.isConnected) el.focus(); }, 0);
      }
      this.wasOpen = open;
    });
  }
}
