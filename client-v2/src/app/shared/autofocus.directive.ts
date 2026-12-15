import { afterNextRender, Directive, ElementRef, inject, input } from '@angular/core';

/**
 * Focus the host element once it renders — works when an element is shown dynamically
 * (e.g. a click-to-edit input created by `@if`), where the native `autofocus` attribute
 * does nothing (it only fires on initial document load).
 *
 * Bare `appAutofocus` always focuses. Bind `[appAutofocus]="expr"` to focus only when a
 * condition holds — e.g. several fields render editable at once but only the clicked one
 * should take the caret (Liam 2026-12-15).
 */
@Directive({
  selector: '[appAutofocus]',
  standalone: true,
})
export class AutofocusDirective {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Bare attribute → '' → focus; `[appAutofocus]="false"` → skip. */
  readonly appAutofocus = input(true, { transform: (v: unknown) => v === '' || v == null ? true : !!v });
  constructor() {
    afterNextRender(() => {
      if (!this.appAutofocus()) return;
      const node = this.el.nativeElement;
      node.focus();
      // Put the caret at the end of an editable text field.
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
        const len = node.value.length;
        try { node.setSelectionRange(len, len); } catch { /* non-text input */ }
      }
    });
  }
}
