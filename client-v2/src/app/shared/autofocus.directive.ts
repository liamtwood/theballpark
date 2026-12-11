import { afterNextRender, Directive, ElementRef, inject } from '@angular/core';

/**
 * Focus the host element once it renders — works when an element is shown dynamically
 * (e.g. a click-to-edit input created by `@if`), where the native `autofocus` attribute
 * does nothing (it only fires on initial document load).
 */
@Directive({
  selector: '[appAutofocus]',
  standalone: true,
})
export class AutofocusDirective {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  constructor() {
    afterNextRender(() => {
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
