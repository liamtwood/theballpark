import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ProfileEditService } from './profile-edit.service';
import { SOCIAL_PLATFORMS, SocialPlatformKey } from '../../../shared/social-links';
import { SaveStatePillComponent } from '../../../shared/save-state-pill/save-state-pill.component';

/** pV2-SOCIAL-LINKS-01 — the Profile "Social Links" card (every org). One
 *  save-on-blur URL field per mainstream platform, each with its brand icon,
 *  bound to the shared ProfileEditService form (`social` map). Persists via
 *  saveSection('social') → the shared save-state pill, same as the other
 *  sections (admin cross-org routing handled by the service). */
@Component({
  selector: 'app-profile-social-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideAngularModule, SaveStatePillComponent],
  template: `
    <div class="ed-card p-6">
      <div class="flex items-center justify-between gap-3">
        <h2 class="bp-card-title">Social Links</h2>
        <app-save-state-pill [state]="store.saveState()" [idleShowsSaved]="true" />
      </div>
      <p class="bp-caption mt-2">Add the social profiles you want shown on your marketplace profile.</p>

      <div class="mt-4 flex flex-col gap-3">
        @for (p of platforms; track p.key) {
          <label class="block">
            <span class="ed-label mb-1.5 flex items-center gap-1.5">
              <lucide-icon [name]="p.icon" [size]="14" /> {{ p.label }}
            </span>
            <input
              class="ed-input"
              type="url"
              inputmode="url"
              autocomplete="off"
              [placeholder]="p.placeholder"
              [disabled]="!store.canEdit()"
              [ngModel]="store.form().social[p.key] ?? ''"
              (ngModelChange)="setSocial(p.key, $event)"
              (blur)="store.saveSection('social')" />
          </label>
        }
      </div>
    </div>
  `,
})
export class ProfileSocialSectionComponent {
  protected readonly store = inject(ProfileEditService);
  protected readonly platforms = SOCIAL_PLATFORMS;

  protected setSocial(key: SocialPlatformKey, value: string): void {
    this.store.patch({ social: { ...this.store.form().social, [key]: value } });
  }
}
