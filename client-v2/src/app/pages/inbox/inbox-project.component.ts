import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, linkedSignal, output, resource, signal, viewChild } from '@angular/core';
import { CodelistService } from '../../core/codelists/codelist.service';
import { unitServesLabel } from '../../shared/unit-display';
import { CurrencyPipe, DatePipe, Location, NgClass } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '../../core/auth/auth.service';
import { InboxBubble, InboxProjectSummary, InboxService, InboxThread, InboxThreadItem } from '../../core/inbox/inbox.service';
import { ProjectDetail, QuoteLine } from '../../core/projects/project.types';
import { TERMINAL_STATUSES, gbp, dayLabel, sameDay } from './inbox-status';
import { lineDisplayCode, needsYou } from '../../core/status/line-display-status';
import { StatusPillComponent } from '../../shared/status-pill/status-pill.component';
import { InboxRailComponent, RailOuter } from './inbox-rail.component';
import { LinePreviewComponent } from '../projects/line-preview.component';
import { lineCost } from '../projects/quote-line.util';
import { lineTotal } from '@ballpark/line-pricing';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { errorDetail } from '../../core/http-error';
import { LineEditorComponent, LineEdit } from '../projects/line-editor.component';
import { CustomizeDialogComponent } from '../projects/customize-dialog.component';
import { ProjectService } from '../../core/projects/project.service';
import { AgentRailComponent, AgentRailContext } from '../projects/agent-rail.component';
import { SowPanelComponent } from './sow-panel.component';
import { ProjectOverviewHeroComponent } from '../projects/project-overview-hero.component';
import { SowService } from '../../core/sow/sow.service';
import { Sow } from '../../core/sow/sow.types';

/** pV2-INBOX-01/03 — the per-project conversation surface, viewer-aware.
 *  Supplier (standalone /inbox/:projectId): the left rail is THEIR items
 *  (category tree, "PROJECT ITEMS" when single); they get compose + the
 *  Accept/Suggest/Request actions. Agency (embedded in the project Inbox
 *  tab): the rail groups by SUPPLIER → their items; read-only for now
 *  (agent compose + actions are the next slice). Right pane = the
 *  conversation (project/counterparty + original/revised header,
 *  gradient/white bubbles). */
@Component({
  selector: 'app-inbox-project',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, DatePipe, NgClass, LucideAngularModule, InboxRailComponent, LinePreviewComponent, CustomizeDialogComponent, LineEditorComponent, AgentRailComponent, ToastModule, StatusPillComponent, SowPanelComponent, ProjectOverviewHeroComponent],
  // BE-00114 — own the MessageService/p-toast so error surfacing works on the
  // STANDALONE supplier route too (inbox/:projectId — not embedded in
  // project-detail, so no parent provider). Injecting a parent-only service here
  // would NullInjector-crash that route.
  providers: [MessageService],
  host: { '[class]': 'hostClass()' },
  template: `
    <p-toast position="bottom-right" styleClass="bp-toast" />
    <!-- No hero on the standalone route — the page flows under the fixed nav like
         every other page; the "Project inbox" / "All messages" heading below leads
         the content (Liam 2026-11-02). -->


    <!-- Embedded: -mx-8 cancels bp-page-body's 32px side padding and px-6 matches
         the hero so the inbox lines up with the banner (like the Marketplace tab,
         Liam 2026-10-29). Standalone keeps the normal bp-page-body. -->
    <div [class]="embedded() ? 'flex min-h-0 flex-1 flex-col px-6 -mt-6 -mx-8' : 'bp-page-body'">
      <!-- FIRST load only. isLoading() is also true while RELOADING, and every
           send/accept/decline reloads — so gating on it alone tore the whole pane
           down each time: the rail's collapse state reset and the compose input
           was destroyed, losing focus after every message (audit 2026-07-17 S1). -->
      @if (threadsRes.isLoading() && !threadsRes.hasValue()) {
        <p class="bp-body-small text-secondary">Loading…</p>
      } @else if (threadsRes.error()) {
        <p class="bp-body-small text-warn">Couldn't load this conversation — please refresh.</p>
      } @else if (threads().length === 0) {
        <p class="bp-body-small text-secondary">No quote requests in this project yet.</p>
      } @else {
        <!-- Full-thread-as-dialog (demo, Liam 2026-11-04): a centred overlay. The
             conversation panel below lifts into a fixed, floating card over this
             backdrop; the rail/assistant/heading drop. ?dialog=1 drives it so the
             landing can open a single-item thread straight in the dialog. -->
        @if (dialogThread()) {
          <div class="fixed inset-0 z-40 bg-[color-mix(in_srgb,var(--color-text)_40%,transparent)]" (click)="exitFullThread()"></div>
        }
        <!-- Heading row above the columns. Normal: "Project inbox" so the rail cards
             and conversation top-align under it. Full thread (Liam 2026-10-29): an
             "All messages" back link that drops the rail + assistant and gives the
             picked conversation the full width. Hidden entirely in dialog mode. -->
        @if (!dialogThread()) {
        @if (fullThread()) {
          <button type="button" class="mx-auto mb-3 flex w-full max-w-[var(--workspace-max)] items-center gap-1.5 px-1 bp-body-small text-secondary transition-colors hover:text-accent" (click)="exitFullThread()">
            <lucide-icon name="arrow-left" [size]="16" /> All messages
          </button>
        } @else if (!embedded()) {
          <!-- Standalone route only: "All messages" back to the Messages landing.
               The "Project inbox" title was removed (Liam 2026-11-06); embedded
               renders no heading so the columns top-align like the other tabs. -->
          <div class="mx-auto mb-3 flex w-full max-w-[var(--workspace-max)] flex-col items-start gap-2 px-1">
            <button type="button" class="flex shrink-0 items-center gap-1.5 bp-body-small text-secondary transition-colors hover:text-accent" (click)="backToMessages()">
              <lucide-icon name="arrow-left" [size]="16" /> All messages
            </button>
          </div>
          <!-- Supplier hero: the project cover/name/date (read-only, no agency stats). -->
          @if (heroProject(); as hp) {
            <div class="mx-auto mb-4 w-full max-w-[var(--workspace-max)] px-1">
              <app-project-overview-hero [project]="hp" [canEdit]="false" [showStats]="false" />
            </div>
          }
        }
        }
        <!-- Standard workspace column: inbox rail | conversation | assistant
             (far-right). Centred to --workspace-max like every other page.
             Rails flank the conversation from lg (1024) like the Marketplace — on
             a laptop it's 2-col (rail + conversation, roomy chat); the assistant
             3rd column comes in at xl. Below lg it stacks. Full thread = one column,
             just the conversation (Liam 2026-10-29). -->
        <div class="mx-auto grid min-h-0 w-full max-w-[var(--workspace-max)] flex-1 grid-cols-1 gap-6"
             [ngClass]="dialogThread() ? 'grid-cols-1'
                       : fullThread() ? 'grid-cols-1 lg:grid-cols-[1fr_300px]'
                       : (showAgent() ? 'lg:grid-cols-[280px_1fr] xl:grid-cols-[260px_1fr_320px]' : 'lg:grid-cols-[280px_1fr]')">
          <!-- Left rail: project context card + thread cards + their items.
               Dropped in full-thread + dialog mode (Liam 2026-10-29/11-04). -->
          @if (!focused()) {
            <app-inbox-rail
              [project]="project()"
              [groups]="railGroups()"
              [selectedThreadId]="selectedThreadId()"
              [selectedId]="selectedId()"
              [isAgency]="isAgency()"
              [selectedSowId]="sowSelected()"
              (selectThread)="selectThread($event)"
              (selectItem)="selectItem($event)"
              (selectSow)="openSow($event)"
              (createSow)="createSow($event)" />
          }

          <!-- SOW selected from the rail: the Statement of Work takes the right pane. -->
          @if (sowThread(); as st) {
            <div class="flex min-h-0 flex-col overflow-y-auto rounded-[var(--radius-card)] border border-hairline bg-surface p-5 shadow-[var(--shadow-xs)]">
              <app-sow-panel [thread]="st" [viewer]="isAgency() ? 'agency' : 'supplier'" [project]="project()"
                             [autoCreate]="sowAutoCreate()" (created)="sowsRes.reload()" />
            </div>
          } @else if (selectedThread(); as t) {
            <div class="flex min-h-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-hairline bg-surface"
                 [ngClass]="dialogThread() ? 'fixed left-1/2 top-1/2 z-50 w-[min(94vw,920px)] max-h-[85vh] -translate-x-1/2 -translate-y-1/2 shadow-[var(--shadow-lg)]' : 'shadow-[var(--shadow-xs)]'">
              <!-- Header — project name with original/revised cost beneath
                   (no agency line / status pill / category·items; that
                   context lives in the rail card). -->
              <div class="border-b border-hairline px-5 py-4">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex min-w-0 items-start gap-3">
                    <!-- Item cover next to the name — same thumb style as the rails /
                         Running budget (Liam 2026-10-29). Only when an item is picked. -->
                    @if (selectedItem(); as sel) {
                      @if (sel.imageUrl) {
                        <img [src]="sel.imageUrl" alt="" class="mt-0.5 h-10 w-10 shrink-0 rounded-[var(--radius-card)] object-cover" />
                      } @else {
                        <div class="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-card)] bg-fill text-muted">
                          <lucide-icon name="image" [size]="16" />
                        </div>
                      }
                    }
                    <span class="group relative">
                    <h2 class="bp-card-title cursor-default">
                      @if (selectedItem(); as it) {
                        {{ it.name }}
                      } @else {
                        {{ isAgency() ? (t.supplierName ?? 'Supplier') : t.projectName }}
                      }
                    </h2>
                    @if (selectedItem(); as it) {
                      <div class="bp-meta mt-0.5">{{ itemSubline(it) }}</div>
                    }
                    <!-- Hover reveals Original / Revised so they're not shown all the time. -->
                    <div class="pointer-events-none absolute left-0 top-full z-30 mt-1 hidden min-w-[11rem] rounded-[var(--radius-card)] border border-hairline bg-surface p-3 shadow-[var(--shadow-md)] group-hover:block">
                      @if (selectedItem(); as it) {
                        <div class="flex items-center justify-between gap-6"><span class="bp-caption">Original</span><span class="bp-body-small text-secondary">{{ (it.priceRef ?? 0) | currency: 'GBP' : 'symbol' : '1.0-0' }}</span></div>
                        <div class="mt-1 flex items-center justify-between gap-6"><span class="bp-caption">Revised</span><span class="bp-body-small font-semibold text-text">{{ (it.priceCurrent ?? it.priceRef ?? 0) | currency: 'GBP' : 'symbol' : '1.0-0' }}</span></div>
                        @if (!isAgency() && custoTotal() != null) {
                          <div class="mt-1 flex items-center justify-between gap-6"><span class="bp-caption">Upgrades</span><span class="bp-body-small text-secondary">{{ custoTotal() | currency: 'GBP' : 'symbol' : '1.0-0' }}</span></div>
                        }
                      } @else {
                        <div class="flex items-center justify-between gap-6"><span class="bp-caption">Original</span><span class="bp-body-small text-secondary">{{ t.originalTotal | currency: 'GBP' : 'symbol' : '1.0-0' }}</span></div>
                        <div class="mt-1 flex items-center justify-between gap-6"><span class="bp-caption">Revised</span><span class="bp-body-small font-semibold text-text">{{ t.revisedTotal | currency: 'GBP' : 'symbol' : '1.0-0' }}</span></div>
                      }
                    </div>
                  </span>
                  </div>
                  <div class="flex shrink-0 items-start gap-2">
                    <!-- Qty · Total on the top row — plain text, no pills; labels
                         semibold, Total value in accent pink. Status pill underneath
                         (Liam 2026-11-19). Total = the hover's "Revised". -->
                    <div class="flex flex-col items-end gap-1">
                      @if (selectedItem(); as it) {
                        <div class="flex items-center gap-2 bp-body-small">
                          <span>Qty:&nbsp;<span class="font-semibold tabular-nums">{{ it.quantity ?? 1 }}</span></span>
                          <span class="text-muted">·</span>
                          <span>Total&nbsp;<span class="font-semibold tabular-nums text-[var(--theme-accent)]">{{ (it.priceCurrent ?? it.priceRef ?? 0) | currency: 'GBP' : 'symbol' : '1.0-0' }}</span></span>
                        </div>
                      }
                      <!-- Codelist-driven status pill (line_display_status) — text +
                           colour editable in Settings ▸ Codelists (Liam 2026-10-29). -->
                      @if (headerStatusCode(); as code) {
                        <app-status-pill list="line_display_status" [code]="code" [strong]="headerNeedsYou()" />
                      }
                    </div>
                    <!-- Dialog mode: a close X replaces the kebab (Customize /
                         Assistant aren't offered in the focused dialog). -->
                    @if (dialogThread()) {
                      <button type="button" class="bp-itemprev-close shrink-0" title="Close" aria-label="Close" (click)="exitFullThread()">
                        <lucide-icon name="x" [size]="18" />
                      </button>
                    } @else {
                    <!-- Kebab menu: Customize + Assistant. -->
                    <div class="relative flex shrink-0 items-center">
                    <button type="button" class="bp-itemprev-close shrink-0" title="More" aria-label="More" (click)="headerMenu.set(!headerMenu())">
                      <lucide-icon name="ellipsis-vertical" [size]="18" />
                    </button>
                    @if (headerMenu()) {
                      <div class="fixed inset-0 z-20" (click)="headerMenu.set(false)"></div>
                      <div class="absolute right-0 top-full z-30 mt-1 min-w-[11rem] overflow-hidden rounded-[var(--radius-card)] border border-hairline bg-surface py-1 shadow-[var(--shadow-md)]">
                        @if (selectedItem(); as it) {
                          <button type="button" class="flex w-full items-center gap-2 px-3 py-2 text-left bp-body-small hover:bg-fill" (click)="toggleCustomize(it); headerMenu.set(false)">
                            <lucide-icon [name]="isCustomizing(it) ? 'x' : 'list-tree'" [size]="15" /> {{ isCustomizing(it) ? 'Close details' : 'Customize' }}
                          </button>
                        }
                        <button type="button" class="flex w-full items-center gap-2 px-3 py-2 text-left bp-body-small hover:bg-fill" (click)="toggleAssistant(); headerMenu.set(false)">
                          <lucide-icon name="sparkles" [size]="15" /> {{ useAssistant() ? 'Hide assistant' : 'Assistant' }}
                        </button>
                      </div>
                    }
                    </div>
                    }
                  </div>
                </div>
              </div>

              @if (customizing(); as c) {
                <!-- pV2-BUILDUP-02 — the estimate builder, inline in the thread
                     pane (replaces the conversation while customizing). -->
                <div class="min-h-0 flex-1 overflow-y-auto">
                  <app-customize-dialog
                    [projectId]="projectId()"
                    [lineId]="c.id"
                    [itemName]="c.name"
                    [originalPrice]="c.priceRef"
                    [currentPrice]="c.priceCurrent ?? c.priceRef"
                    [baseUnitPrice]="c.unitPriceRef"
                    [baseUnit]="c.unit"
                    [baseQuantity]="c.quantity"
                    [baseCategoryId]="c.line?.categoryId ?? null"
                    [previewLine]="c.line"
                    (saved)="onCustomizeSaved()"
                    (changed)="onCustomizeChanged()"
                    (sendCost)="onSendCost($event)"
                    (cancel)="customizing.set(null)" />
                </div>
              } @else {

              <!-- Bubbles — on the page (parchment) ground so the white
                   agency bubbles read as cards; "You" stays gradient. In a
                   filtered (item) view, broadcasts fade + carry a General tag. -->
              <!-- Embedded (project Inbox tab): the conversation FLOWS — no inner
                   scroll, messages render inline and the page scrolls (a "Full
                   thread" view for long histories comes next). Standalone (the
                   supplier per-project inbox route) keeps the bounded inner scroll
                   since it's still viewport-fit (Liam 2026-10-29). -->
              <!-- Both embedded and standalone FLOW now — no internal scroll; the
                   page scrolls (Liam 2026-11-02). -->
              <!-- In the dialog the panel is height-bounded, so the messages get
                   their own inner scroll (the page flow otherwise applies). -->
              <div #msgScroll class="flex flex-col gap-3 bg-surface px-5 py-4"
                   [ngClass]="dialogThread() ? 'min-h-0 flex-1 overflow-y-auto' : ''">
                @if (selectedItem()) {
                <!-- Compact view shows only the CURRENT round (from your last message
                     on); settled earlier messages collapse to this count, which opens
                     Full thread (Liam 2026-10-30). Hidden when already in full thread. -->
                @if (!focused() && hiddenBeforeCount() > 0) {
                  <button type="button" class="mx-auto mb-1 flex items-center gap-1.5 rounded-full border border-hairline bg-surface px-3 py-1 bp-caption text-secondary transition-colors hover:bg-fill" (click)="openFullThread()">
                    <lucide-icon name="chevron-up" [size]="13" />
                    {{ hiddenBeforeCount() }} earlier message{{ hiddenBeforeCount() === 1 ? '' : 's' }} — Full thread
                  </button>
                }
                @for (m of displayMessages(); track m.id; let last = $last; let i = $index) {
                  <!-- WhatsApp-style day divider when the day changes (Liam 2026-10-31). -->
                  @if (showDaySeparator(i)) {
                    <div class="mx-auto my-1 rounded-full bg-fill px-3 py-0.5 bp-caption text-secondary">{{ dayLabel(m.createdAt, true) }}</div>
                  }
                  <!-- Item card(s) render ABOVE the message bubble — the item is always
                       above its message (Liam 2026-11-02).
                       The item(s) this quote request covers, as attachments:
                       collapsed to a name bar, expanding in place to the SAME
                       preview card the Estimate rail renders. Fixed w-80 in both
                       states so expanding never changes the width. -->
                  @for (line of cardsFor(m); track line.id) {
                    <!-- Align to the sender's side — the brief is the agent's
                         own message, so in the agent inbox the attachment sits
                         right (mine); on the supplier side it sits left. -->
                    <div class="w-80 max-w-full" [class.self-end]="m.mine">
                      @if (isAttachmentOpen(m.id, line.id)) {
                        <div class="bp-card p-4">
                          <app-line-preview [line]="line" [collapsible]="true" closeIcon="chevron-up" closeLabel="Minimise"
                                            (closed)="toggleAttachment(m.id, line.id)" />
                        </div>
                      } @else {
                        <button type="button"
                                class="flex w-full items-center gap-2 rounded-[var(--radius-card)] border border-hairline bg-surface px-3 py-2.5 text-left shadow-[var(--shadow-xs)] transition-colors hover:bg-fill"
                                (click)="toggleAttachment(m.id, line.id)">
                          <lucide-icon name="paperclip" [size]="14" class="shrink-0 text-muted" />
                          <span class="bp-list-title min-w-0 flex-1 truncate">{{ line.name }}</span>
                          <lucide-icon name="chevron-down" [size]="15" class="shrink-0 text-muted" />
                        </button>
                      }
                    </div>
                  }
                  <!-- Revised item card delivered with a "New Cost" message —
                       show/hide collapsible, same pattern as the brief
                       attachment above (independent toggle: different message id). -->
                  @for (line of proposalCardsFor(m); track line.id) {
                    <div class="w-80 max-w-full" [class.self-end]="m.mine">
                      @if (isAttachmentOpen(m.id, line.id)) {
                        <div class="bp-card p-4">
                          @if (isEditingLine(line)) {
                            <!-- Inline edit — shared LineEditor (name/cost/unit/
                                 description/services/details). Supplier: a cost
                                 change fires a New-Cost proposal (onLineSave). -->
                            <app-line-editor [line]="line" [saving]="savingDetails()"
                                             (save)="onLineSave(line, $event)" (cancel)="cancelEdit()" />
                          } @else {
                            <!-- Read-only; the supplier clicks the card to edit. -->
                            <div [class.cursor-pointer]="!isAgency()" [attr.title]="isAgency() ? null : 'Click to edit'" (click)="beginEdit(line)">
                              <app-line-preview [line]="line" [collapsible]="true" closeIcon="chevron-up" closeLabel="Minimise"
                                                (closed)="toggleAttachment(m.id, line.id)" />
                            </div>
                          }
                        </div>
                      } @else {
                        <button type="button"
                                class="flex w-full items-center gap-2 rounded-[var(--radius-card)] border border-hairline bg-surface px-3 py-2.5 text-left shadow-[var(--shadow-xs)] transition-colors hover:bg-fill"
                                (click)="toggleAttachment(m.id, line.id)">
                          <lucide-icon name="paperclip" [size]="14" class="shrink-0 text-muted" />
                          <span class="bp-list-title min-w-0 flex-1 truncate">{{ line.name }}</span>
                          <span class="bp-pill bp-pill--muted shrink-0">Revised</span>
                          <lucide-icon name="chevron-down" [size]="15" class="shrink-0 text-muted" />
                        </button>
                      }
                    </div>
                  }
                  <!-- Message bubble AFTER the item card(s) — item always above (Liam 2026-11-02). -->
                  <div class="flex flex-col" [class.items-end]="m.mine" [class.items-start]="!m.mine">
                    <div class="bp-bubble" [class.bp-bubble--mine]="m.mine" [class.bp-bubble--general]="isGeneral(m)" [class.bp-blink]="blinkMsg() && last">
                      <span class="bp-bubble__author">
                        {{ m.author }}
                        @if (isGeneral(m)) {
                          <span class="bp-bubble__general">General</span>
                        }
                      </span>
                      <span class="bp-bubble__body">{{ m.body }}</span>
                    </div>
                    <span class="bp-meta mt-1 px-1">{{ m.createdAt | date: 'shortTime' }}</span>
                  </div>
                }
                } @else {
                  <!-- No conversation until an item is picked (Liam 2026-08-30). -->
                  <div class="flex flex-1 items-center justify-center px-6 text-center">
                    <p class="bp-body-small text-secondary">Select an item above to view its conversation.</p>
                  </div>
                }
              </div>

              <!-- Compose — moved ABOVE the cost actions (Liam 2026-10-29): the
                   message input + Send sit directly under the conversation; the
                   Accept / Change / Delete cost controls follow below. -->
              <div class="flex items-center gap-2 border-t border-hairline bg-surface px-4 py-3">
                <div class="flex h-[42px] flex-1 items-center gap-2 rounded-[var(--radius-field)] border border-hairline bg-surface px-3 shadow-[var(--shadow-xs)] focus-within:border-accent">
                  <input
                    #composeInput
                    class="w-full border-none bg-transparent p-0 text-md outline-none ring-0 placeholder:text-muted focus:ring-0"
                    [placeholder]="selectedItem() ? 'Type your message…' : 'Select an item above to reply'"
                    [value]="draft()"
                    [disabled]="sending() || !selectedItem()"
                    (input)="draft.set($any($event.target).value)"
                    (keydown.enter)="send(t.id)"
                  />
                </div>
                <button
                  type="button"
                  class="bp-msg-btn shrink-0"
                  style="padding-left: 12px; padding-right: 12px"
                  title="Send"
                  aria-label="Send"
                  [disabled]="!draft().trim() || sending() || !selectedItem()"
                  (click)="send(t.id)"
                >
                  <lucide-icon name="send" [size]="16" />
                </button>
              </div>

              <!-- Per-item actions — the selected item, when it's still
                   actionable (not terminal). Accept the current cost, or
                   propose a new one. Both viewers act; the server maps the
                   side (supplier vs agency). -->
              <!-- pV2-INTENT-01 — the standing Accept / Suggest / Request / Decline
                   / Customize actions moved to the Assistant rail's chips. Only the
                   Suggest-new-cost rate entry stays here (opened by that chip). -->
              @if (selectedItem(); as it) {
                @if (!isTerminal(it.status) && proposing()) {
                  <div class="flex flex-wrap items-center gap-2 border-t border-hairline px-4 py-2.5">
                    <span class="bp-body-small text-secondary">New total cost for <span class="font-semibold text-text">{{ it.name }}</span></span>
                    <div class="flex h-8 items-center rounded-[var(--radius-field)] border border-hairline bg-surface pl-2.5 focus-within:border-accent">
                      <span class="bp-body-small text-muted">£</span>
                      <input
                        type="number"
                        class="h-8 w-28 border-none bg-transparent px-1.5 text-md outline-none"
                        [value]="proposeTotal() ?? ''"
                        [disabled]="sending()"
                        placeholder="Total"
                        (input)="proposeTotal.set($any($event.target).valueAsNumber)"
                        (keydown.enter)="submitPropose(it)"
                      />
                    </div>
                    <button type="button" class="bp-btn-outline" [disabled]="sending()" (click)="proposing.set(false)">Cancel</button>
                    <button type="button" class="bp-msg-btn" [disabled]="sending() || proposeTotal() == null" (click)="submitPropose(it)">Send cost</button>
                  </div>
                }
              }

              <!-- Bottom action row. Accept / Change / Delete show for an ACTIVE item
                   in the classic (non-AI) path; Full thread shows for ANY selected
                   item in normal mode — including terminal (agreed/booked/declined),
                   where the whole point is to review the thread. ONE row so Full
                   thread lines up with the actions when both show (Liam 2026-10-30). -->
              @if (selectedItem(); as it) {
                @let showClassic = showClassicActions() && !isTerminal(it.status);
                <!-- Full thread shows on the project inbox (embedded tab OR the
                     standalone agency page) whenever we're not already focused; the
                     pref decides page vs dialog on click (Liam 2026-11-04). -->
                @let showFull = !focused();
                @if (showClassic || showFull) {
                  <div class="flex flex-wrap items-center gap-2 border-t border-hairline bg-surface px-4 py-2.5">
                    @if (showClassic) {
                      <button type="button" class="bp-act bp-act--primary" [disabled]="sending()" (click)="accept(it)">
                        <lucide-icon name="circle-check-big" [size]="15" /> Accept Cost
                      </button>
                      <button type="button" class="bp-act bp-act--transparent" [disabled]="sending()" (click)="startPropose(it)">
                        <lucide-icon name="circle-dollar-sign" [size]="15" /> Change Cost
                      </button>
                      <!-- "Delete Item" is a label for Decline (declines the line by
                           side; never a hard delete). -->
                      <button type="button" class="bp-act bp-act--red" [disabled]="sending()" (click)="decline(it)">
                        <lucide-icon name="trash-2" [size]="15" /> Delete Item
                      </button>
                    }
                    @if (showFull) {
                      <!-- Full thread — bottom-right; focuses this conversation (rail +
                           assistant drop, full width); "All messages" returns. -->
                      <button type="button" class="bp-act bp-act--transparent ml-auto" (click)="openFullThread()" title="Open the full thread">
                        <lucide-icon name="maximize-2" [size]="15" /> Full thread
                      </button>
                    }
                  </div>
                }
              }

              }
            </div>
          }

          <!-- pV2-INTENT-01 — the reusable conversational assistant rail (xl only),
               acting on the selected line; hidden while the Customize builder owns
               the pane. -->
          @if (showAgent() && !focused()) {
            <aside class="hidden min-h-0 xl:flex xl:flex-col">
              <app-agent-rail [context]="agentContext()!"
                              (quickAction)="onAgentQuick($event)"
                              (changed)="onCustomizeChanged()"
                              (accept)="onAgentAccept()" (decline)="onAgentDecline($event)"
                              (suggestCost)="onAgentSuggestCost($event)" (sendMessage)="onAgentSend($event)"
                              (addQuestion)="onAgentAddQuestion($event)" (close)="toggleAssistant()" />
            </aside>
          }

          <!-- Full-thread (page) context panel to the RIGHT of the conversation
               (Liam 2026-11-04): a lead-supplier note, the line's price status, and
               the indicative-estimate disclaimer. Full-width page only; the dialog
               stays a single focused card. -->
          @if (fullThread() && !dialogThread()) {
            <aside class="flex flex-col gap-4 self-start rounded-[var(--radius-card)] border border-hairline bg-surface p-5 shadow-[var(--shadow-xs)]">
              <!-- Lead-supplier note (static explainer copy — no lead-supplier /
                   price-match feature behind it yet). -->
              <div class="rounded-[var(--radius-card)] px-4 py-3 bg-[color-mix(in_srgb,var(--theme-accent)_14%,var(--color-surface))]">
                <p class="bp-body-small text-text">Lead supplier for this section — they get first refusal to match the best price you're quoted.</p>
              </div>
              <!-- Price status for the selected line. -->
              <div>
                <h3 class="bp-card-title mb-1">Price</h3>
                @if (selectedItem(); as it) {
                  @if (it.status === 'booked' || (it.buyerAccepted && it.sellerAccepted)) {
                    <p class="bp-body-small text-text">{{ (it.priceCurrent ?? it.priceRef ?? 0) | currency: 'GBP' : 'symbol' : '1.0-0' }} — confirmed</p>
                  } @else {
                    <p class="bp-body-small text-secondary">No confirmed price yet — the supplier can add one here.</p>
                  }
                } @else {
                  <p class="bp-body-small text-secondary">No confirmed price yet — the supplier can add one here.</p>
                }
              </div>
              <!-- Indicative-estimate disclaimer. -->
              <p class="bp-caption text-muted">Ballpark estimates are indicative and subject to supplier confirmation, final scope, availability, delivery requirements and VAT.</p>
            </aside>
          }
        </div>

        <!-- Indicative-estimate disclaimer, below the rails (Liam 2026-10-29).
             In full-thread it lives in the right context panel instead; hidden in
             dialog mode (it would sit behind the backdrop). -->
        @if (!focused()) {
          <p class="bp-caption mx-auto mt-4 max-w-[var(--workspace-max)] px-4 text-center text-muted">
            Ballpark estimates are indicative and subject to supplier confirmation, final scope, availability, delivery requirements and VAT.
          </p>
        }
      }
    </div>
  `,
})
export class InboxProjectComponent {
  private readonly inbox = inject(InboxService);
  private readonly toast = inject(MessageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly auth = inject(AuthService);
  private readonly codelistSvc = inject(CodelistService);
  // item_unit labels for the top-bar sub-line ("Package (serves 150) · Menu 1").
  private readonly itemUnitsRes = resource({ loader: () => this.codelistSvc.list('item_unit') });
  /** The top-bar sub-line: unit (+ serves) · variant, e.g. "Package (serves 150) · Menu 1". */
  protected itemSubline(it: InboxThreadItem): string {
    const unit = unitServesLabel(it.unit, it.unitSize, this.itemUnitsRes.value());
    return [unit, it.variant].filter((x) => !!x).join(' · ');
  }

  /** Supplier (standalone page) or agency (embedded project Inbox tab). */
  readonly viewer = input<'supplier' | 'agency'>('supplier');
  /** Embedded (agency tab) gets the project as an input; the supplier page
   *  reads it from the route. */
  readonly projectIdInput = input<string | null>(null, { alias: 'projectId' });
  readonly embedded = input(false);
  /** Host this component AS the full-thread dialog without a route change — the
   *  inbox landing mounts it over itself for a single-item thread so clicking a
   *  card opens the dialog in place instead of navigating (Liam 2026-11-04). */
  readonly forceDialog = input(false);
  /** The counterparty thread to open on load (same effect as ?supplier=) — lets
   *  the landing deep-link a supplier's thread into the hosted dialog. */
  readonly supplierOrgId = input<string | null>(null);
  /** Emitted when the hosted dialog is dismissed (backdrop / close ✕) so the
   *  landing can tear it down. */
  readonly close = output<void>();

  /** Embedded (the project Inbox tab) is told its viewer explicitly; the
   *  standalone /inbox/:projectId route serves BOTH sides, so derive the
   *  viewer from the signed-in org type there (agency card → agency view,
   *  supplier card → supplier view). */
  protected readonly isAgency = computed(() =>
    this.embedded()
      ? this.viewer() === 'agency'
      : this.auth.user()?.activeOrgType === 'agency'
  );
  protected readonly hostClass = computed(() =>
    // Standalone now FLOWS like every other page (was bp-vpfit) — Liam 2026-11-02.
    this.embedded() ? 'flex min-h-0 flex-1 flex-col' : 'block'
  );

  private readonly routeProjectId = toSignal(
    this.route.paramMap.pipe(map((p) => p.get('projectId') ?? '')),
    { initialValue: '' }
  );
  /** The key from the URL/input — a UUID or the project's human ref (EP-00021).
   *  Drives the threads fetch; the service resolves ref→id. */
  protected readonly fetchKey = computed(() => this.projectIdInput() || this.routeProjectId());
  /** The CANONICAL project id: the resolved UUID once threads load, else the URL
   *  key. Every id-based call (add question, components, line details, agent rail)
   *  uses this so they always hit the UUID endpoints even when the URL is a ref. */
  protected readonly projectId = computed(() => this.project()?.id ?? this.fetchKey());

  /** Deep-link: ?item=<lineId> selects that line on first load (from the
   *  Messages landing envelope). Honoured once, then normal selection takes over. */
  private readonly wantItem = toSignal(
    this.route.queryParamMap.pipe(map((p) => p.get('item'))),
    { initialValue: this.route.snapshot.queryParamMap.get('item') }
  );

  /** Deep-link: ?supplier=<orgId> opens that counterparty's thread on first
   *  load (from the Running budget "Add item" action) — selects its first item
   *  so you land in the conversation ready to add a requirement. Honoured once. */
  private readonly wantSupplier = toSignal(
    this.route.queryParamMap.pipe(map((p) => p.get('supplier'))),
    { initialValue: this.route.snapshot.queryParamMap.get('supplier') }
  );

  /** Deep-link: ?sow=1 opens the SOW panel on first load (from the home / feed
   *  "Statement of Work" link). Honoured once, then normal selection takes over. */
  private readonly wantSow = toSignal(
    this.route.queryParamMap.pipe(map((p) => p.get('sow'))),
    { initialValue: this.route.snapshot.queryParamMap.get('sow') }
  );

  protected readonly threadsRes = resource({
    params: () => this.fetchKey() || undefined,
    loader: ({ params }) => firstValueFrom(this.inbox.projectInbox(params)),
  });
  protected readonly project = computed<InboxProjectSummary | null>(() => this.threadsRes.value()?.project ?? null);
  protected readonly threads = computed<InboxThread[]>(() => this.threadsRes.value()?.threads ?? []);
  // Supplier hero — a minimal ProjectDetail from the inbox project summary.
  protected readonly heroProject = computed<ProjectDetail | null>(() => {
    const p = this.threadsRes.value()?.project;
    if (!p) return null;
    return { id: p.id, name: p.name, description: p.description, coverUrl: p.coverUrl, coverFocalX: p.coverFocalX, coverFocalY: p.coverFocalY, eventDate: p.eventDate } as unknown as ProjectDetail;
  });

  // SOW node (rail) → the Statement of Work takes the right pane. The selected id
  // is the counterparty on the thread (supplier for the agency, agency for the
  // supplier); sowThread resolves a matching thread for projectId + supplierOrgId.
  protected readonly sowSelected = signal<string | null>(null);
  protected readonly sowThread = computed<InboxThread | null>(() => {
    const sel = this.sowSelected();
    if (!sel) return null;
    const ts = this.threads();
    return ts.find((t) => (this.isAgency() ? t.supplierOrgId : t.agencyOrgId) === sel) ?? ts[0] ?? null;
  });
  protected openSow(id: string): void { this.sowSelected.set(id); }
  // ?sow=1 → open the SOW for the first thread once the threads load (honoured once).
  private sowLinkHonoured = false;
  private readonly sowDeepLink = effect(() => {
    const ts = this.threads();
    if (this.sowLinkHonoured || !this.wantSow() || !ts.length) return;
    const t = ts.find((x) => x.items.length) ?? ts[0];
    if (!t) return;
    this.sowSelected.set(this.isAgency() ? t.supplierOrgId : t.agencyOrgId);
    this.sowLinkHonoured = true;
  });

  // Supplier hit + on the (not-yet-created) SOW node: open the panel and bump a
  // nonce the panel's effect watches to run its own create() flow. Keeping create
  // in the panel means one owner for prefill→build→POST; (created) reloads the
  // rail node pill here.
  protected readonly sowAutoCreate = signal(0);
  protected createSow(id: string): void {
    this.sowSelected.set(id);
    this.sowAutoCreate.update((n) => n + 1);
  }

  // SOWs for the rail node (status pill + last-edited date), keyed by supplier.
  private readonly sowSvc = inject(SowService);
  protected readonly sowsRes = resource({
    params: () => this.projectId() || undefined,
    loader: ({ params }) => firstValueFrom(this.sowSvc.list(params)),
  }); // protected: the SOW panel's (created) reloads this to refresh the rail node
  private readonly sowBySupplier = computed(() => {
    const m = new Map<string, Sow>();
    for (const s of this.sowsRes.value() ?? []) {
      if (s.status === 'declined') continue;
      const prev = m.get(s.supplierOrgId);
      if (!prev || new Date(s.createdAt) > new Date(prev.createdAt)) m.set(s.supplierOrgId, s);
    }
    return m;
  });
  protected readonly singleCategory = computed(() => this.threads().length <= 1);

  /** One rail card per thread. Agency view labels by supplier; supplier
   *  view is the category tree ("PROJECT ITEMS" when single). The card's
   *  top row selects the whole thread; "N Items" expands. (Multi-category
   *  suppliers show one card per category — punted edge.) */
  /** The nested rail tree — the Final-Quote containment pattern applied to the
   *  inbox hierarchy. Outer card = the counterparty (agency view groups by
   *  SUPPLIER; supplier view groups by the AGENCY); each thread becomes a
   *  category band with its items. Threads arrive newest-first, so the outers
   *  and their cats keep that order. */
  protected readonly railGroups = computed<RailOuter[]>(() => {
    const outers = new Map<string, RailOuter>();
    for (const t of this.threads()) {
      const key = (this.isAgency() ? t.supplierOrgId : t.agencyOrgId) ?? t.id;
      let o = outers.get(key);
      if (!o) {
        const sup = this.isAgency() ? key : (t.supplierOrgId ?? null);
        const sow = sup ? this.sowBySupplier().get(sup) : undefined;
        o = {
          id: key,
          sow: sow ? { status: sow.status, updatedAt: sow.updatedAt } : undefined,
          label: (this.isAgency() ? t.supplierName : t.agencyName) ?? (this.isAgency() ? 'Supplier' : 'Agency'),
          // Always a Ballpark glyph in the rail (no supplier/agency logo image).
          // building-2 (Lucide's two-tower complex) for both directions — Liam
          // 2026-10-19 (asked for "building-complex"; building-2 is the nearest
          // real Lucide glyph, we don't mix icon sets).
          iconName: 'building-2',
          total: 0,
          cats: [],
        };
        outers.set(key, o);
      }
      o.cats.push({
        threadId: t.id,
        categoryName: t.categoryName ?? 'Project items',
        // Same category icon the Final Quote card uses (from the QuoteLine).
        iconName: t.items[0]?.line?.categoryIconName ?? 'folder',
        items: t.items,
      });
      o.total += t.revisedTotal;
    }
    return [...outers.values()];
  });

  /** The FIRST item is auto-selected on load (Liam 2026-09-02) so you land
   *  straight in its conversation + Assistant. Selecting arms another item;
   *  the pick is preserved across reloads. */
  protected readonly selectedId = linkedSignal<InboxThread[], string | null>({
    source: this.threads,
    // Preserve the armed item across reloads (a send/accept/customize reloads
    // the threads) — only re-default when it's gone (else replies fell back to
    // "General", Liam 2026-08-28). Default = the first item of the first thread
    // that has one.
    computation: (ts, prev) => {
      const id = prev?.value ?? null;
      // First resolution: honour a ?item= deep-link if it exists in the threads.
      // Match the project_items ROW id (agent links) OR the catalogue item_id
      // (supplier home / landing links), and return the row id (Liam 2026-11-02).
      if (!id) {
        const want = this.wantItem();
        if (want) {
          for (const t of ts) {
            const hit = t.items.find((i) => i.id === want || i.itemId === want);
            if (hit) return hit.id;
          }
        }
        // ?supplier= (or the supplierOrgId input) → first item of that counterparty's thread.
        const wantSup = this.supplierOrgId() || this.wantSupplier();
        if (wantSup) {
          const t = ts.find((x) => (this.isAgency() ? x.supplierOrgId : x.agencyOrgId) === wantSup && x.items.length);
          if (t) return t.items[0].id;
        }
      }
      if (id && ts.some((t) => t.items.some((i) => i.id === id))) return id;
      return ts.find((t) => t.items.length)?.items[0]?.id ?? null;
    },
  });
  protected readonly selectedThreadId = linkedSignal<InboxThread[], string | null>({
    source: this.threads,
    // Keep the current thread across reloads; default to the first thread that
    // has items (matching the auto-selected item above) when the previous is gone.
    computation: (ts, prev) => {
      const id = prev?.value ?? null;
      // First resolution: the thread that holds the ?item= deep-link.
      if (!id) {
        const want = this.wantItem();
        const t = want ? ts.find((th) => th.items.some((i) => i.id === want || i.itemId === want)) : null;
        if (t) return t.id;
      }
      if (id && ts.some((t) => t.id === id)) return id;
      return (ts.find((t) => t.items.length) ?? ts[0])?.id ?? null;
    },
  });

  protected readonly selectedThread = computed<InboxThread | null>(() => {
    const ts = this.threads();
    return ts.find((t) => t.id === this.selectedThreadId()) ?? ts[0] ?? null;
  });

  protected readonly selectedItem = computed<InboxThreadItem | null>(() => {
    const id = this.selectedId();
    if (!id) return null;
    return this.selectedThread()?.items.find((i) => i.id === id) ?? null;
  });

  /** The selected item's canonical status code (codelist-driven pill in the
   *  conversation header). Null when no item is selected. */
  protected readonly headerStatusCode = computed(() => {
    const it = this.selectedItem();
    return it ? lineDisplayCode(it, this.isAgency() ? 'buyer' : 'seller') : null;
  });

  /** Bold the header pill when the selected line is on the current user
   *  (Liam 2026-10-30). */
  protected readonly headerNeedsYou = computed(() => {
    const it = this.selectedItem();
    return it ? needsYou(it, this.isAgency() ? 'buyer' : 'seller') : false;
  });

  // ── pV2-INTENT-01 — the conversational assistant rail on the selected line ──
  /** Context handed to the reusable agent rail (null → no line selected). */
  protected readonly agentContext = computed<AgentRailContext | null>(() => {
    const it = this.selectedItem();
    if (!it) return null;
    const terminal = this.isTerminal(it.status);
    return {
      projectId: this.projectId(),
      lineId: it.id,
      itemName: it.name,
      baseCost: it.unitPriceRef ?? null,
      unit: it.unit ?? null,
      quantity: it.quantity ?? null,
      periods: it.line?.periods ?? null,
      currentTotal: it.priceCurrent ?? it.priceRef ?? null,
      // A flat-priced line has no per-unit cost — reopen the Suggest form with a
      // blank New cost (+ the flat Total), matching how it was stored.
      currentUnitCost: it.flatTotal != null ? null : (it.unitPriceCurrent ?? it.unitPriceRef ?? null),
      installCost: it.installCost ?? null,
      installUnit: it.installUnit ?? null,
      installApplies: it.installed !== false && (it.installCost ?? 0) > 0,
      deliveryDate: this.fmtEventDate(),
      acceptedAt: this.myAcceptedAt(it),
      currentDescription: it.description ?? it.line?.description ?? null,
      componentNames: it.line?.components?.map((c) => c.name) ?? it.line?.extras ?? [],
      role: this.isAgency() ? 'agent' : 'supplier',
      currencyCode: it.line?.supplierCurrency ?? null,
      canAccept: !terminal,
      canDecline: !terminal,
      stateSummary: this.stateSummaryFor(it),
    };
  });
  /** pV2-INTENT-02 #2 — a one-line summary of the counterparty's last move on the
   *  line, from thread state (status + per-side accepts). Deterministic, not LLM. */
  private stateSummaryFor(it: InboxThreadItem): string | null {
    const other = this.isAgency() ? 'supplier' : 'agent';
    const total = it.priceCurrent ?? it.priceRef;
    const amt = total != null ? gbp(total) : 'the cost';
    const otherAccepted = this.isAgency() ? it.sellerAccepted : it.buyerAccepted;
    if (it.buyerAccepted && it.sellerAccepted) return `both sides accepted ${amt}.`;
    if (otherAccepted) return `the ${other} accepted ${amt}.`;
    const st = it.status ?? '';
    if (st === 'adjusted_by_supplier' && this.isAgency()) return `the supplier proposed ${amt}.`;
    if (st === 'adjusted_by_agent' && !this.isAgency()) return `the agent proposed ${amt}.`;
    if (st.startsWith('declined')) {
      const by = st.includes('supplier') ? 'supplier' : 'agent';
      if (by === other) return `the ${other} declined.`;
    }
    if (st === 'brief_sent' && !this.isAgency()) return 'you’ve been asked to quote this.';
    return null;
  }
  /** Whether to drive line actions via the AI Assistant rail (default) or the
   *  classic per-line buttons. User-toggleable, remembered per browser. */
  protected readonly useAssistant = signal(this.readAssistantPref());
  private readAssistantPref(): boolean {
    try { return localStorage.getItem('bp_use_assistant') !== '0'; } catch { return true; }
  }
  protected toggleAssistant(): void {
    const next = !this.useAssistant();
    this.useAssistant.set(next);
    try { localStorage.setItem('bp_use_assistant', next ? '1' : '0'); } catch { /* private mode */ }
  }
  /** Show the rail (xl) when a line is selected, Customize isn't taking the pane,
   *  and the user hasn't switched to the classic buttons. */
  protected readonly showAgent = computed(() => !!this.agentContext() && !this.customizing() && this.useAssistant());
  /** Show the classic per-line action buttons (the non-AI path). */
  protected readonly showClassicActions = computed(() => !!this.selectedItem() && !this.customizing() && !this.useAssistant());
  protected onAgentQuick(key: string): void {
    const it = this.selectedItem();
    if (!it) return;
    switch (key) {
      case 'accept': this.accept(it); this.blinkNextMessage(); break;
      case 'suggest': this.startPropose(it); break;
      case 'info': this.requestInfo(it); break;
      case 'decline': this.decline(it); break;
      case 'customize': this.toggleCustomize(it); break;
    }
  }
  /** The per-unit rate that makes the line total (incl install) equal `total`
   *  — the inverse of lineCost's install handling. */
  private rateForLineTotal(it: InboxThreadItem, total: number, installChoice?: boolean): number {
    const qty = it.quantity || 1;
    const installed = (installChoice ?? (it.installed !== false)) && (it.installCost ?? 0) > 0;
    if (!installed || it.installCost == null) return total / qty;
    const ic = it.installCost;
    switch (it.installUnit) {
      case 'per_order': return (total - ic) / qty;
      case 'percentage': return total / (qty * (1 + ic / 100));
      default: return total / qty - ic; // per_item
    }
  }
  /** When the CURRENT viewer's side accepted this line (ms), else null — the
   *  Assistant annotates "Accept the cost (accepted N mins ago)". */
  private myAcceptedAt(it: InboxThreadItem): number | null {
    const iso = this.isAgency() ? it.buyerAcceptedAt : it.sellerAcceptedAt;
    if (!iso) return null;
    const ms = Date.parse(iso);
    return isNaN(ms) ? null : ms;
  }
  /** The project's event/delivery date, formatted for the Assistant confirm. */
  private fmtEventDate(): string | null {
    const iso = this.project()?.eventDate ?? null;
    if (!iso) return null;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  protected onAgentAccept(): void {
    const it = this.selectedItem();
    if (it) { this.accept(it); this.blinkNextMessage(); }
  }
  /** WhatsApp-style day label for a bubble's timestamp (Today / Yesterday /
   *  weekday / dd-MMM-yyyy). */
  protected readonly dayLabel = dayLabel;
  /** Show a day divider before the message at index i: always for the first, then
   *  whenever its day differs from the previous message's. */
  protected showDaySeparator(i: number): boolean {
    const msgs = this.displayMessages();
    if (!msgs.length) return false;
    if (i === 0) return true;
    return !sameDay(msgs[i - 1].createdAt, msgs[i].createdAt);
  }

  /** Blink the newest conversation bubble (twice) after a confirmation posts. */
  protected readonly blinkMsg = signal(false);
  private blinkNextMessage(): void {
    // Stays on long enough for the accept reply + reload to land, so the newly
    // mounted bubble (which reads blinkMsg on creation) runs the animation.
    this.blinkMsg.set(true);
    setTimeout(() => this.blinkMsg.set(false), 3500);
  }
  /** Decline/cancel; when the Assistant supplies a reason, post it straight away. */
  protected async onAgentDecline(reason: string): Promise<void> {
    const it = this.selectedItem();
    const t = this.selectedThread();
    if (!it) return;
    this.decline(it); // arms the decline + prefills the composer
    if (reason && t) {
      const verb = this.isAgency() ? 'Cancel' : 'Decline';
      this.draft.set(`${it.name} — ${verb} because ${reason}`);
      await this.send(t.id);
    }
  }
  protected onAgentSuggestCost(payload: { unitCost: number | null; total: number; message: string; installed: boolean }): void {
    const it = this.selectedItem();
    if (!it) return;
    const text = payload.message?.trim() || `${it.name} cost updated to ${gbp(payload.total)} by ${this.actorName()}`;
    if (payload.unitCost != null) {
      // PER-UNIT: store the per-unit cost directly (the server derives the line
      // total via the shared formula, so no rounding drift). Install: undefined
      // = keep the existing basis; 0 = turn it off. The server clears flat_total.
      const installCost = payload.installed ? undefined : 0;
      void this.itemAction(it.id, 'adjust', payload.unitCost, text, installCost);
    } else {
      // FLAT: store the flat line total; the server nulls price_current. Install
      // is folded into the flat amount, so turn the per-line basis off (0).
      void this.itemAction(it.id, 'adjust', undefined, text, 0, payload.total);
    }
    this.blinkNextMessage();
  }
  /** pV2-INTENT-02 — the agent added a QUESTION: create the unpriced kind='question'
   *  child on the line, then post the request into the thread (tagged to the line)
   *  so the supplier sees it + it lands in the conversation. */
  protected async onAgentAddQuestion(q: { name: string; qty: number; unit: string | null; description: string | null }): Promise<void> {
    const it = this.selectedItem();
    const t = this.selectedThread();
    if (!it || !t || this.sending()) return;
    this.sending.set(true);
    try {
      await firstValueFrom(this.projects.addQuestion(this.projectId(), it.id, {
        name: q.name, quantity: q.qty, unit: q.unit, description: q.description,
      }));
      const text = q.description?.trim() || `Requested: ${q.qty}× ${q.name}`;
      await firstValueFrom(this.inbox.reply(t.id, { text, taggedItemId: it.itemId ?? undefined }));
      this.threadsRes.reload();
      this.blinkNextMessage();
    } catch (err) {
      console.error('[inbox] add question failed', err);
      this.toast.add({ severity: 'error', summary: "Couldn't add the question — please try again.", detail: errorDetail(err), life: 5000 });
    } finally {
      this.sending.set(false);
    }
  }
  protected onAgentSend(text: string): void {
    if (!text.trim() || !this.selectedThread()) return;
    this.draft.set(text);
    void this.send(this.selectedThread()!.id);
  }

  /** Click a thread card's top row: view the whole thread (clears any item
   *  filter — also the "back to all" gesture). */
  protected selectThread(threadId: string): void {
    this.sowSelected.set(null);
    this.selectedThreadId.set(threadId);
    this.selectedId.set(null);
    this.decliningId.set(null);
  }

  /** Click an item: arm it (and switch to its thread); clicking the armed
   *  item again clears it back to thread-level chat. */
  protected selectItem(itemId: string): void {
    this.sowSelected.set(null);
    this.decliningId.set(null); // switching items abandons a pending decline
    if (this.selectedId() === itemId) {
      this.selectedId.set(null);
      return;
    }
    const t = this.threads().find((th) => th.items.some((i) => i.id === itemId));
    if (t) this.selectedThreadId.set(t.id);
    this.selectedId.set(itemId);
    // If a DIFFERENT line is being customized, don't leave the builder stranded
    // on the old line while the header shows the new one: save the current draft,
    // then reopen the builder fresh on the newly-selected line.
    const cur = this.customizing();
    if (cur && cur.id !== itemId) {
      this.customizeDialog()?.saveDraftPublic(); // captures rows synchronously
      const next = t?.items.find((i) => i.id === itemId) ?? null;
      this.customizing.set(null); // tear the builder down…
      if (next) setTimeout(() => this.customizing.set(next)); // …and reopen on the new line
    }
  }

  /** The bubbles to render: the whole thread at parent level; when an item
   *  is selected, its tagged messages PLUS the untagged broadcasts. */
  protected readonly visibleMessages = computed(() => {
    const t = this.selectedThread();
    if (!t) return [];
    const itemId = this.selectedItem()?.itemId;
    if (!itemId) return t.messages;
    // Under a selected item, show ONLY that item's messages. The brief and real
    // messages are tagged, so they still appear; untagged "General" chatter is NOT
    // broadcast under every item any more (it muddled each line's view — v2.255).
    // General messages remain visible in the thread overview (no item selected).
    return t.messages.filter((m) => m.taggedItemIds.includes(itemId));
  });

  /** The compact "current round" slice (normal inbox): the LAST response from each
   *  party — your most recent message AND theirs — plus anything between/after.
   *  Everything before is settled history, shown only in Full thread. Until BOTH
   *  sides have spoken (fresh brief, or no reply yet) there's nothing settled to
   *  collapse → show all. Rule confirmed by Liam 2026-10-30: …80 → 150 → 90 →
   *  (you) 100 → (supplier) 120 displays just the 100 and 120. */
  protected readonly roundMessages = computed(() => {
    const msgs = this.visibleMessages();
    let lastMine = -1, lastTheirs = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (lastMine < 0 && msgs[i].mine) lastMine = i;
      if (lastTheirs < 0 && !msgs[i].mine) lastTheirs = i;
      if (lastMine >= 0 && lastTheirs >= 0) break;
    }
    if (lastMine < 0 || lastTheirs < 0) return msgs; // one side only → nothing to collapse
    const start = Math.min(lastMine, lastTheirs);
    return start <= 0 ? msgs : msgs.slice(start);
  });
  /** How many settled messages the compact view hides (0 = nothing to collapse). */
  protected readonly hiddenBeforeCount = computed(
    () => this.visibleMessages().length - this.roundMessages().length
  );
  /** What the conversation actually renders: the full history in Full thread, the
   *  compact current round otherwise. */
  protected readonly displayMessages = computed(() =>
    this.focused() ? this.visibleMessages() : this.roundMessages()
  );

  /** A broadcast shown inside a filtered (item) view — gets the faded
   *  "general" treatment so it doesn't read as misplaced. */
  protected isGeneral(m: InboxBubble): boolean {
    return !!this.selectedItem() && m.taggedItemIds.length === 0;
  }

  /** The item attachments hang under the INITIAL quote-request (brief) message —
   *  the thread's first bubble ("review the item(s) below"). Each mounts the
   *  SAME preview card the Estimate rail uses, collapsed to a name bar by
   *  default. In a filtered (item-selected) view only that one line shows. */
  protected readonly cardsByMessage = computed(() => {
    const t = this.selectedThread();
    const map = new Map<string, QuoteLine[]>();
    if (!t) return map;
    const selKey = this.selectedItem()?.itemId ?? null;
    // Attach each item's preview card to the FIRST message tagged to that item —
    // its own brief/request. (Previously pinned to the thread's oldest message,
    // so a late-added item's card rode a brief it wasn't tagged to and never
    // showed once the per-item filter landed — v2.256.)
    const lineByItemId = new Map<string, QuoteLine>();
    for (const it of t.items) if (it.itemId && it.line) lineByItemId.set(it.itemId, it.line);
    const targets = selKey ? [selKey] : [...lineByItemId.keys()];
    for (const itemId of targets) {
      const line = lineByItemId.get(itemId);
      if (!line) continue;
      const firstMsg = t.messages.find((m) => m.taggedItemIds.includes(itemId));
      if (!firstMsg) continue;
      const arr = map.get(firstMsg.id) ?? [];
      arr.push(line);
      map.set(firstMsg.id, arr);
    }
    return map;
  });

  protected cardsFor(m: InboxBubble): QuoteLine[] {
    return this.cardsByMessage().get(m.id) ?? [];
  }

  /** The id of the LAST "New Cost Suggested" message in the current view — the
   *  revised card renders under this message only, so it appears ONCE (at the
   *  latest revision) instead of under every proposal in the history. */
  protected readonly lastProposalMessageId = computed<string | null>(() => {
    const msgs = this.visibleMessages();
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (/new cost suggested/i.test(msgs[i].body)) return msgs[i].id;
    }
    return null;
  });
  /** The revised item card(s) delivered with a "New Cost" message — the current
   *  line (supplier's edited name/description/services + revised price) for the
   *  item(s) the message proposed a new cost on. Only the LATEST proposal
   *  renders the card (it reflects the last-edited line), so it appears once. */
  protected proposalCardsFor(m: InboxBubble): QuoteLine[] {
    if (m.id !== this.lastProposalMessageId()) return [];
    const t = this.selectedThread();
    if (!t) return [];
    return t.items
      .filter((it) => it.itemId && m.taggedItemIds.includes(it.itemId) && it.line)
      .map((it) => it.line!);
  }


  /** Per-attachment expand state, keyed `<messageId>:<lineId>` so the same item
   *  can be open under one message and closed under another. */
  private readonly openAttachments = signal<ReadonlySet<string>>(new Set());
  protected isAttachmentOpen(messageId: string, lineId: string): boolean {
    return this.openAttachments().has(`${messageId}:${lineId}`);
  }
  protected toggleAttachment(messageId: string, lineId: string): void {
    const key = `${messageId}:${lineId}`;
    this.openAttachments.update((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** Tree-header label: the category name when there's more than one
   *  category, else "PROJECT ITEMS". */
  protected headerLabel(t: InboxThread): string {
    return this.singleCategory() || !t.categoryName ? 'PROJECT ITEMS' : t.categoryName;
  }

  // ── Compose ───────────────────────────────────────────────────────────
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  /** When set, the composed message ALSO declines this item id on send — armed
   *  by the Decline/Cancel action, which seeds the box with a reason to finish
   *  (mirrors Request Info). Cleared on send or when the selection changes. */
  protected readonly decliningId = signal<string | null>(null);

  /** Send the composed message in the given thread, then refresh so the new
   *  bubble appears. When a decline is armed, the reason is posted AND the item
   *  is marked declined in the same reply. */
  protected async send(threadId: string): Promise<void> {
    const text = this.draft().trim();
    if (!text) { console.warn('[inbox] send skipped: empty message'); return; }
    if (this.sending()) { console.warn('[inbox] send skipped: a send is already in flight'); return; }
    this.sending.set(true);
    try {
      const decId = this.decliningId();
      if (decId) {
        // The typed reason becomes the bubble; the action marks it declined.
        await firstValueFrom(this.inbox.reply(threadId, { text, itemActions: [{ itemId: decId, action: 'decline' }] }));
      } else {
        // A message composed with an item selected tags it; otherwise it's a
        // thread-level broadcast.
        const taggedItemId = this.selectedItem()?.itemId ?? undefined;
        await firstValueFrom(this.inbox.reply(threadId, { text, taggedItemId }));
      }
      this.draft.set('');
      this.decliningId.set(null);
      this.threadsRes.reload();
    } catch (err) {
      // BE-00114 — keep the draft so the user can retry, but SURFACE the failure
      // (was silently swallowed).
      console.error('[inbox] send failed', err);
      this.toast.add({ severity: 'error', summary: "Couldn't send your message — please try again.", detail: errorDetail(err), life: 5000 });
    } finally {
      this.sending.set(false);
    }
  }

  /** Header kebab menu (Customize + Assistant) open state. */
  protected readonly headerMenu = signal(false);

  /** Full-thread focus mode, driven by ?full=1 so EVERY entry path reaches the same
   *  place: the agent Messages landing, the in-tab "Full thread" button, AND the
   *  SUPPLIER landing's item rows on the standalone /inbox/:projectId route
   *  (Liam 2026-10-30 — no longer gated on embedded, so the supplier gets it too).
   *  "All messages" uses browser back to return wherever you came from. */
  private readonly fullParam = toSignal(
    this.route.queryParamMap.pipe(map((p) => p.get('full') === '1')),
    { initialValue: this.route.snapshot.queryParamMap.get('full') === '1' }
  );
  protected readonly fullThread = computed(() => this.fullParam());

  /** Full-thread-as-DIALOG mode (demo), driven by ?dialog=1. Same conversation,
   *  lifted into a centred overlay instead of taking the page. The agent Messages
   *  landing opens a single-item thread straight here; the in-page "Full thread"
   *  button opens it too when the demo pref is on (Liam 2026-11-04). */
  private readonly dialogParam = toSignal(
    this.route.queryParamMap.pipe(map((p) => p.get('dialog') === '1')),
    { initialValue: this.route.snapshot.queryParamMap.get('dialog') === '1' }
  );
  protected readonly dialogThread = computed(() => this.dialogParam() || this.forceDialog());
  /** "Focused" = full history + no rails — true for BOTH the full-thread page and
   *  the full-thread dialog. Layout gates read this; only the dialog adds overlay
   *  chrome (dialogThread). */
  protected readonly focused = computed(() => this.fullThread() || this.dialogThread());

  /** The demo preference (shared with the inbox landing checkbox) — Full thread
   *  opens as a dialog when set, else as the in-page full-width page. */
  private fullAsDialogPref(): boolean {
    try { return localStorage.getItem('bp_inbox_full_dialog') === '1'; } catch { return false; }
  }
  /** Enter full-thread — ?dialog=1 (overlay) when the demo pref is on, else ?full=1
   *  (page). Both merge so browser back returns to this inbox view. */
  protected openFullThread(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.fullAsDialogPref() ? { dialog: 1 } : { full: 1 },
      queryParamsHandling: 'merge',
    });
  }
  /** "All messages" / dialog close — the landing-hosted dialog tears down via the
   *  close output (no route change); otherwise go back to wherever you came from. */
  protected exitFullThread(): void {
    if (this.forceDialog()) { this.close.emit(); return; }
    this.location.back();
  }
  /** Project-view back → the Messages landing (history-aware, else route there). */
  protected backToMessages(): void {
    if (history.length > 1) this.location.back();
    else void this.router.navigateByUrl('/inbox');
  }

  // ── Per-item actions (Accept / Propose new price) ──────────────────────
  protected readonly proposing = signal(false);
  protected readonly proposePrice = signal<number | null>(null);
  /** The proposed FLAT line total (Change cost edits the total by default). */
  protected readonly proposeTotal = signal<number | null>(null);
  /** The proposed per-line install cost (raw value under the item's basis). */
  protected readonly proposeInstall = signal<number | null>(null);

  /** Terminal items are read-only (no actions). */
  protected isTerminal(status: string): boolean {
    return TERMINAL_STATUSES.has(status);
  }

  // ── pV2-BUILDUP-02 — supplier Customize (build the line from components) ──
  private readonly projects = inject(ProjectService);
  protected readonly customizing = signal<InboxThreadItem | null>(null);
  /** The live builder instance (present only while customizing) — used to
   *  save-before-switch when the user picks a different line. */
  private readonly customizeDialog = viewChild(CustomizeDialogComponent);
  /** The selected line's estimate (component cost) total — the header's
   *  "Customizations" figure. Loaded on selection (supplier viewer only). */
  protected readonly custoTotal = signal<number | null>(null);
  private readonly custoLoader = effect(() => {
    const it = this.selectedItem();
    if (this.isAgency() || !it) { this.custoTotal.set(null); return; }
    this.loadCustoTotal(it.id);
  });
  private loadCustoTotal(lineId: string): void {
    this.projects.getComponents(this.projectId(), lineId).subscribe({
      next: (res) => this.custoTotal.set(
        res.components.length ? res.components.reduce((s, c) => s + (c.selection_type === 'selected' ? (Number(c.base_price) || 0) * Math.max(1, c.quantity || 1) : 0), 0) : null
      ),
      error: () => this.custoTotal.set(null),
    });
  }
  protected openCustomize(it: InboxThreadItem): void { this.customizing.set(it); }
  protected isCustomizing(it: InboxThreadItem | null): boolean { return !!it && this.customizing()?.id === it.id; }
  /** Header toggle: open the inline estimate for this line, or close it. */
  protected toggleCustomize(it: InboxThreadItem): void {
    this.customizing.set(this.isCustomizing(it) ? null : it);
  }
  protected onCustomizeSaved(): void {
    const it = this.customizing();
    this.customizing.set(null);
    if (it) this.loadCustoTotal(it.id); // refresh the header figure
    this.threadsRes.reload(); // pull the revised price back in
  }
  /** Draft saved (estimate stays open) — reload so the thread header's revised
   *  total reflects the current buildup. */
  protected onCustomizeChanged(): void {
    const it = this.customizing();
    if (it) this.loadCustoTotal(it.id);
    this.threadsRes.reload();
  }
  /** Send New Cost — post the built-up total as a new-cost proposal (the same
   *  negotiation move as "Suggest New Cost": message + status + price). */
  protected async onSendCost(total: number): Promise<void> {
    const it = this.customizing();
    this.customizing.set(null);
    if (!it) return;
    const rate = total / (it.quantity || 1); // price_current is the per-unit rate
    const from = it.priceCurrent ?? it.priceRef ?? 0;
    await this.itemAction(it.id, 'adjust', rate, `${it.name} ${gbp(from)} New Cost Suggested ${gbp(total)} by ${this.actorName()}`);
    this.loadCustoTotal(it.id);
  }

  // ── Edit a line inline — the supplier clicks the read-only revised card and
  //    it becomes the shared <app-line-editor>. The read-only Details total
  //    reuses the same shared formatter. ────────────────────────────────────
  protected readonly editingLine = signal<QuoteLine | null>(null);
  protected readonly savingDetails = signal(false);

  /** Fallback currency symbol — a code, else the project currency, else £. */
  /** The client-facing line TOTAL shown as the preview headline. */
  protected isEditingLine(line: QuoteLine): boolean {
    return this.editingLine()?.id === line.id;
  }
  /** Supplier clicks the read-only revised card → open the inline editor.
   *  Agent view is read-only (no-op). */
  protected beginEdit(line: QuoteLine): void {
    if (this.isAgency()) return;
    this.editingLine.set(line);
  }
  protected cancelEdit(): void {
    this.editingLine.set(null);
  }
  /** Persist the edit. Text fields (name/unit/description/services/details) go
   *  via updateLineDetails; a PRICE change fires the same "New Cost Suggested"
   *  proposal as the propose flow (supplier→agent negotiation), keeping
   *  price_current + the chat line in sync. */
  protected async onLineSave(line: QuoteLine, edit: LineEdit): Promise<void> {
    if (this.savingDetails()) return;
    this.savingDetails.set(true);
    try {
      await firstValueFrom(this.projects.updateLineDetails(this.projectId(), line.id, {
        name: edit.name,
        unit: edit.unit,
        description: edit.description,
        services: edit.services,
        details: edit.details,
      }));
      const oldRate = line.basePrice ?? 0;
      const newRate = Number(edit.cost);
      if (Number.isFinite(newRate) && newRate >= 0 && Math.abs(newRate - oldRate) > 0.005) {
        const nm = edit.name?.trim() || line.name || 'Item';
        const fromTotal = lineCost(line);
        // pV2-PRICING-SSOT-01 2a — the proposed rate is a negotiated figure, so
        // mark it negotiated: list tiers must not override what's being typed.
        const newTotal = lineCost({ ...line, basePrice: newRate, negotiated: true });
        await this.itemAction(line.id, 'adjust', newRate, `${nm} ${gbp(fromTotal)} New Cost Suggested ${gbp(newTotal)} by ${this.actorName()}`);
      }
      this.editingLine.set(null);
      this.threadsRes.reload();
    } catch (err) {
      // BE-00114 — keep the editor open on failure, but surface the error.
      console.error('[inbox] save line details failed', err);
      this.toast.add({ severity: 'error', summary: "Couldn't save your changes — please try again.", detail: errorDetail(err), life: 5000 });
    } finally {
      this.savingDetails.set(false);
    }
  }

  protected accept(it: InboxThreadItem): void {
    this.disarmDecline(); // superseding action — see disarmDecline()
    const cost = it.priceCurrent ?? it.priceRef ?? 0;
    void this.itemAction(it.id, 'accept', undefined, `${it.name} ${gbp(cost)} Cost Accepted by ${this.actorName()}`);
  }
  /** Decline the item — marks it declined (never removed). Like Request Info,
   *  seed the compose box with the item + reason stem and focus it; the user
   *  finishes the reason and Sends, which posts it AND declines the line. The
   *  server maps `decline` to declined_by_supplier / declined_by_agent. */
  protected decline(it: InboxThreadItem): void {
    const verb = this.isAgency() ? 'Cancel' : 'Decline';
    this.decliningId.set(it.id);
    this.draft.set(`${it.name} — ${verb} because `);
    this.composeInput()?.nativeElement.focus();
  }
  protected startPropose(it: InboxThreadItem): void {
    this.disarmDecline(); // superseding action — see disarmDecline()
    // Change cost edits the LINE TOTAL by default (saved as a flat total).
    this.proposeTotal.set(it.priceCurrent ?? it.priceRef ?? 0);
    this.proposing.set(true);
  }

  /** Cancel a pending decline.
   *
   *  ARMED-STATE HYGIENE (audit 2026-07-17 B1): `decline()` arms `decliningId` and
   *  the NEXT send() posts the decline. Every sibling action a user could
   *  plausibly reach instead — Accept, Suggest New Cost, Request Information —
   *  therefore has to disarm it, or clicking Decline then changing your mind
   *  silently declines the line on your next message. Request Info was the sharp
   *  one: it OVERWRITES the seeded reason text, so the only visible clue was gone
   *  and the user believed they'd asked a question.
   *
   *  Rule for anything added here later: any `xxxId` signal that one action arms
   *  must be cleared by every sibling action that can follow it. */
  private disarmDecline(): void {
    this.decliningId.set(null);
  }

  /** The item's unit as a plain label ("head", "linear m"). */
  protected unitLabel(it: InboxThreadItem): string {
    return it.unit ? it.unit.replace(/_/g, ' ') : 'unit';
  }

  /** Install-basis label for the breakdown ('' when the line isn't installed). */
  protected installLabel(it: InboxThreadItem): string {
    if (it.installed === false || !it.installCost) return '';
    switch (it.installUnit) {
      case 'percentage': return `${it.installCost}% install`;
      case 'per_order': return `${gbp(it.installCost)} install / order`;
      default: return `${gbp(it.installCost)} install / ${this.unitLabel(it)}`;
    }
  }

  /** Line total at a given per-unit rate + install cost — via the ONE definition
   *  (pV2-PRICING-SSOT-01). The propose-box rate is a NEGOTIATED figure, so it's
   *  fed as `priceCurrent` (no list tiers). `install` defaults to the line's
   *  current install cost. */
  protected lineTotalAt(it: InboxThreadItem, rate: number, install?: number | null): number {
    const ic = install === undefined ? it.installCost : install;
    return lineTotal({
      priceCurrent: rate,
      quantity: it.quantity ?? 1,
      // pV2-STORE-QTY-TIME-01 — HOW LONG from the embedded line (time items only; null ⇒ 1).
      periods: it.line?.periods ?? null,
      installed: it.installed,
      installCost: ic,
      installUnit: it.installUnit,
      honourFlat: false,
    });
  }

  /** Live line total for the rate + install being typed in the propose box. */
  protected readonly proposedTotal = computed<number | null>(() => {
    const it = this.selectedItem();
    const rate = this.proposePrice();
    return it && rate != null && rate >= 0 ? this.lineTotalAt(it, rate, this.proposeInstall()) : null;
  });

  /** Whether the selected line has an install charge to negotiate. */
  protected canInstall(it: InboxThreadItem): boolean {
    return it.installed !== false && it.installCost != null;
  }

  /** "Request Information" — seed the compose box with the item + cost so
   *  the supplier edits/adds detail, then send (chat-only; no status change). */
  private readonly composeInput = viewChild<ElementRef<HTMLInputElement>>('composeInput');
  private readonly msgScroll = viewChild<ElementRef<HTMLDivElement>>('msgScroll');
  /** Auto-scroll the conversation to the newest message (any send/accept/reload). */
  private readonly autoScroll = effect(() => {
    this.visibleMessages(); // re-run whenever the message list changes
    const el = this.msgScroll()?.nativeElement;
    if (el) setTimeout(() => { el.scrollTop = el.scrollHeight; });
  });
  protected requestInfo(it: InboxThreadItem): void {
    this.disarmDecline(); // superseding action — this OVERWRITES the decline stem
    const cost = it.priceCurrent ?? it.priceRef ?? 0;
    this.draft.set(`${it.name} ${gbp(cost)} `);
    this.composeInput()?.nativeElement.focus();
  }
  protected async submitPropose(it: InboxThreadItem): Promise<void> {
    // Change cost sets a FLAT line total (price_current null, flat_total set) —
    // the 6th arg. The bubble + header then show this total directly.
    const total = this.proposeTotal();
    if (total == null || total < 0) return;
    const fromTotal = it.priceCurrent ?? it.priceRef ?? 0;
    await this.itemAction(
      it.id,
      'adjust',
      undefined,
      `${it.name} ${gbp(fromTotal)} New Cost Suggested ${gbp(total)} by ${this.actorName()}`,
      0,
      total,
    );
    this.proposing.set(false);
  }

  /** The acting user's name for the action chat line ("… by Ryan"). */
  private actorName(): string {
    const u = this.auth.user();
    return u?.displayName || u?.email || 'you';
  }

  /** A per-item action posts a matching chat line + the state change, then
   *  refreshes so the bubble + the item's pill update together. */
  private async itemAction(itemId: string, action: 'accept' | 'adjust', price?: number, text?: string, installCost?: number, flatTotal?: number): Promise<void> {
    const thread = this.selectedThread();
    // BE-00114 — a silent early-return here reads to the user as "the button does
    // nothing". Surface WHY (no thread / already sending) instead of no-op'ing.
    if (!thread) { console.warn('[inbox] itemAction skipped: no selected thread'); return; }
    if (this.sending()) { console.warn('[inbox] itemAction skipped: a send is already in flight'); return; }
    this.sending.set(true);
    try {
      await firstValueFrom(this.inbox.reply(thread.id, { text, itemActions: [{ itemId, action, price, installCost, flatTotal }] }));
      this.threadsRes.reload();
    } catch (err) {
      // BE-00114 — was swallowed silently (no toast, invisible failure). Surface it.
      console.error('[inbox] itemAction failed', err);
      this.toast.add({ severity: 'error', summary: "Couldn't update the item — please try again.", detail: errorDetail(err), life: 5000 });
    } finally {
      this.sending.set(false);
    }
  }

}

