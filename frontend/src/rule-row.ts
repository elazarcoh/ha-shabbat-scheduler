import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import {
  formatOutcome,
  formatOutcomeAt,
  formatWarning,
  outcomeIsBad,
  ruleBrief,
  ruleColour,
  warningsForRule,
} from './format';
import { t } from './strings';
import type { Defaults, Hass, RuleData, WarningData } from './types';

@customElement('shabbat-rule-row')
export class ShabbatRuleRow extends LitElement {
  @property({ attribute: false }) hass: Hass | null = null;
  @property({ attribute: false }) rule!: RuleData;
  @property({ attribute: false }) defaults: Defaults = {};
  @property({ attribute: false }) warnings: WarningData[] = [];
  @property({ type: Boolean }) canWrite = false;
  @property() toggleError: string | null = null;
  @property() language = 'en';

  /** Where the row menu is open, in viewport pixels; null when closed. */
  @state() private _menu: { x: number; y: number } | null = null;
  private _pressTimer: ReturnType<typeof setTimeout> | null = null;
  private _pressStart: { x: number; y: number } | null = null;
  /** A long press just opened the menu: swallow the click that follows. */
  private _suppressClick = false;

  /** How long a touch must be held to open the menu. */
  static LONG_PRESS_MS = 500;

  static override styles = css`
    /* Each rule is a soft tile: time | what | switch, with the rule's
       colour as a stripe on the start edge instead of a 10px dot. A grid
       rather than the old wrapping flex row, so a long name or summary
       wraps inside its own column and never pushes the switch onto a
       line of its own - which is what made the phone layout look
       scattered. */
    .row {
      --rule-color: transparent;
      position: relative;
      overflow: hidden;
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      column-gap: 14px;
      row-gap: 2px;
      align-items: center;
      margin-block: 8px;
      padding-block: 12px;
      padding-inline: 14px 12px;
      border-radius: 14px;
      /* Halfway to the card colour: the plain secondary background is
         a heavy grey slab in the light theme. */
      background: color-mix(in srgb, var(--secondary-background-color, #f4f4f4) 60%, var(--card-background-color, #fff));
      transition: background 0.15s ease, transform 0.1s ease;
    }
    .row:hover { background: color-mix(in srgb, var(--secondary-background-color, #f4f4f4) 85%, var(--primary-color, #03a9f4)); }
    .row:active { transform: scale(0.99); }
    /* The rule's own colour, if it has one, as a straight bar on the
       start edge (a coloured border would curve round the corners). */
    .row::before {
      content: '';
      position: absolute;
      inset-block: 0;
      inset-inline-start: 0;
      inline-size: 5px;
      background: var(--rule-color);
    }
    .row.disabled { opacity: 0.55; }
    .row.disabled .time { text-decoration: line-through; text-decoration-thickness: 1px; }
    .dot { display: none; }
    .time {
      grid-column: 1;
      grid-row: 1;
      font-variant-numeric: tabular-nums;
      font-size: 1.3em;
      font-weight: 600;
      letter-spacing: 0.01em;
      align-self: start;
      line-height: 1.3;
    }
    .body { grid-column: 2; grid-row: 1 / span 2; min-inline-size: 0; }
    .row-toggle { grid-column: 3; grid-row: 1; flex: none; }
    .tag {
      grid-column: 1;
      grid-row: 2;
      align-self: start;
      font-size: 0.75em;
      color: var(--secondary-text-color, #666);
    }
    .conflict { grid-column: 3; grid-row: 2; justify-self: center; color: var(--warning-color, #d9822b); }
    .title { font-weight: 500; line-height: 1.35; }
    .brief {
      color: var(--secondary-text-color, #666);
      font-size: 0.85em;
      line-height: 1.4;
      overflow-wrap: anywhere;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    /* A rule with no name has no .title to caption, so .brief takes
       over its exact look instead of staying a small, grey second line
       with nothing above it to be second TO. Same text either way -
       only a rule's own name changes which class it renders in. */
    .brief.promoted {
      color: inherit;
      font-size: 1em;
      font-weight: 500;
    }
    /* Inline and always visible: there is no hover on the wall tablet
       this card is built for, so a tooltip would show nobody anything. */
    .conflict-detail, .last-outcome, .row-error, .problems {
      font-size: 0.8em;
      overflow-wrap: anywhere;
      margin-block-start: 6px;
      padding-block: 3px;
      padding-inline: 8px;
      border-radius: 8px;
      inline-size: fit-content;
      max-inline-size: 100%;
      box-sizing: border-box;
    }
    .conflict-detail {
      color: var(--warning-color, #d9822b);
      background: color-mix(in srgb, var(--warning-color, #d9822b) 14%, transparent);
    }
    .last-outcome {
      color: var(--secondary-text-color, #666);
      background: color-mix(in srgb, var(--secondary-text-color, #666) 12%, transparent);
    }
    /* Not the warning colour: a rule that did not run is not an error in
       the card, and the conflict warning colour is already taken. */
    .last-outcome.bad {
      color: var(--error-color, #c62828);
      background: color-mix(in srgb, var(--error-color, #c62828) 14%, transparent);
    }
    .last-outcome-at { opacity: 0.8; margin-inline-start: 0.5em; }
    .row-error, .problems {
      color: var(--error-color, #c62828);
      background: color-mix(in srgb, var(--error-color, #c62828) 14%, transparent);
    }
    .row { cursor: pointer; }
    .row:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 2px; }
    /* A long press on a touch screen must open OUR menu, not select the
       row's text or pop the browser's own callout. */
    .row { -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }
    .menu-backdrop { position: fixed; inset: 0; z-index: 9; }
    .menu {
      position: fixed;
      z-index: 10;
      min-inline-size: 9em;
      background: var(--card-background-color, #fff);
      color: var(--primary-text-color, #111);
      border: 1px solid var(--divider-color, #e0e0e0);
      border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
      padding-block: 4px;
    }
    .menu button {
      display: block;
      inline-size: 100%;
      font: inherit;
      text-align: start;
      background: none;
      border: none;
      color: inherit;
      padding-block: 10px;
      padding-inline: 16px;
      cursor: pointer;
    }
    .menu button:hover { background: var(--secondary-background-color, #f4f4f4); }
    .menu .menu-delete { color: var(--error-color, #c62828); }
  `;

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._cancelPress();
  }

  private _openMenu(x: number, y: number) {
    if (!this.canWrite) return;
    // Keep the menu on screen near the pointer: it is ~10em wide and two
    // items tall, so pull it back from the right and bottom edges.
    const maxX = Math.max(0, window.innerWidth - 180);
    const maxY = Math.max(0, window.innerHeight - 110);
    this._menu = { x: Math.min(x, maxX), y: Math.min(y, maxY) };
  }

  private _closeMenu() {
    this._menu = null;
  }

  private _cancelPress() {
    if (this._pressTimer !== null) clearTimeout(this._pressTimer);
    this._pressTimer = null;
    this._pressStart = null;
  }

  /**
   * Touch only. A mouse already has right-click (`contextmenu`), and
   * Android Chrome fires `contextmenu` on a long press too - but iOS
   * Safari never does, so the timer is what makes it work on an iPad.
   * Both paths just set `_menu`, so a browser that fires both opens it
   * once.
   */
  private _onPointerDown(event: PointerEvent) {
    if (!this.canWrite || event.pointerType === 'mouse') return;
    this._cancelPress();
    this._pressStart = { x: event.clientX, y: event.clientY };
    this._pressTimer = setTimeout(() => {
      const start = this._pressStart;
      this._pressTimer = null;
      if (start === null) return;
      this._suppressClick = true;
      this._openMenu(start.x, start.y);
    }, ShabbatRuleRow.LONG_PRESS_MS);
  }

  private _onPointerMove(event: PointerEvent) {
    // A scroll, not a hold.
    const start = this._pressStart;
    if (start === null) return;
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
      this._cancelPress();
    }
  }

  private _onContextMenu(event: MouseEvent) {
    if (!this.canWrite) return;
    event.preventDefault();
    this._cancelPress();
    this._openMenu(event.clientX, event.clientY);
  }

  private _onRowClick() {
    if (this._suppressClick) {
      this._suppressClick = false;
      return;
    }
    this._open();
  }

  private _delete() {
    this._closeMenu();
    this.dispatchEvent(
      new CustomEvent('rule-delete', {
        detail: { rule: this.rule },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private _renderMenu() {
    if (this._menu === null) return nothing;
    return html`<div class="menu-layer">
      <div
        class="menu-backdrop"
        @click=${(event: Event) => { event.stopPropagation(); this._closeMenu(); }}
        @contextmenu=${(event: Event) => { event.preventDefault(); this._closeMenu(); }}
      ></div>
      <div
        class="menu"
        role="menu"
        style="left:${this._menu.x}px;top:${this._menu.y}px"
      >
        <button
          class="menu-edit"
          role="menuitem"
          @click=${(event: Event) => { event.stopPropagation(); this._closeMenu(); this._open(); }}
        >${t(this.language, 'edit_rule')}</button>
        <button
          class="menu-delete"
          role="menuitem"
          @click=${(event: Event) => { event.stopPropagation(); this._delete(); }}
        >${t(this.language, 'delete_rule')}</button>
      </div>
    </div>`;
  }

  private _open() {
    this.dispatchEvent(
      new CustomEvent('rule-open', {
        detail: { rule: this.rule },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /**
   * The conflict text is rendered inline, not only as a `title=` tooltip.
   * There is no hover on the wall tablet this card is built for, so the
   * tooltip showed nobody anything: the badge said a conflict existed and
   * gave no way to find out what it was. Conflicts are warned and never
   * auto-resolved, so which device and which time clash is the entire
   * actionable content.
   *
   * Always on rather than tap-to-expand: an expander nobody taps is the
   * same silence in a different shape. It costs one short line on the
   * rare row that has a conflict, so the timeline stays scannable.
   *
   * Every conflict, not just the first: `unattachedWarnings` treats a
   * warning as handled the moment it names a displayed rule, so a second
   * conflict on this row that we did not draw would show up nowhere at
   * all - not here and not in the banner.
   */
  override render() {
    const conflicts = warningsForRule(this.rule.id, this.warnings);
    const title = this.rule.name;
    // Nothing at all for a rule that has never come due - an empty
    // outcome line on every row of a fresh install would train the reader
    // to skip exactly the line that matters on the one night it appears.
    const outcome = this.rule.last_outcome ?? null;
    const problems = this.rule.problems ?? [];
    const when = outcome === null ? '' : formatOutcomeAt(outcome.at, this.language);
    return html`
      <div class="row-wrap">
      <div
        class="row ${this.rule.enabled ? '' : 'disabled'}"
        style=${this.rule.color ? `--rule-color:${this.rule.color}` : ''}
        tabindex="0"
        role="button"
        @click=${() => this._onRowClick()}
        @contextmenu=${(event: MouseEvent) => this._onContextMenu(event)}
        @pointerdown=${(event: PointerEvent) => this._onPointerDown(event)}
        @pointermove=${(event: PointerEvent) => this._onPointerMove(event)}
        @pointerup=${() => this._cancelPress()}
        @pointercancel=${() => this._cancelPress()}
        @pointerleave=${() => this._cancelPress()}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            this._open();
          } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
            this._openMenu(box.left + 16, box.top + box.height / 2);
          }
        }}
      >
        ${this.canWrite
          ? html`<ha-selector
              class="row-toggle"
              .hass=${this.hass}
              .selector=${{ boolean: {} }}
              .value=${this.rule.enabled}
              @click=${(event: Event) => event.stopPropagation()}
              @keydown=${(event: Event) => event.stopPropagation()}
              @value-changed=${() => {
                this.dispatchEvent(
                  new CustomEvent('rule-toggle-enabled', {
                    detail: { rule: this.rule },
                    bubbles: true,
                    composed: true,
                  }),
                );
              }}
            ></ha-selector>`
          : nothing}
        <span class="dot" style="background:${ruleColour(this.rule)}"></span>
        <span class="time">${this.rule.time.slice(0, 5)}</span>
        <div class="body">
          ${title ? html`<div class="title">${title}</div>` : nothing}
          <div class="brief ${title ? '' : 'promoted'}">
            ${ruleBrief(this.rule, this.defaults, this.hass)}
          </div>
          ${this.toggleError !== null
            ? html`<div class="row-error">${this.toggleError}</div>`
            : nothing}
          ${outcome !== null
            ? html`<div class="last-outcome ${outcomeIsBad(outcome) ? 'bad' : ''}">
                <span>${formatOutcome(outcome, this.language)}</span>
                ${when ? html`<span class="last-outcome-at">${when}</span>` : nothing}
              </div>`
            : nothing}
          ${problems.length
            ? html`<div class="problems">
                ${problems.map(
                  (problem) =>
                    html`<div>${t(this.language, 'rule_problems')}${problem}</div>`,
                )}
              </div>`
            : nothing}
          ${conflicts.length
            ? html`<div class="conflict-detail">
                ${conflicts.map(
                  (conflict) =>
                    html`<div>${formatWarning(conflict, this.language)}</div>`,
                )}
              </div>`
            : nothing}
        </div>
        ${this.rule.enabled
          ? nothing
          : html`<span class="tag">${t(this.language, 'disabled_rule')}</span>`}
        ${conflicts.length
          ? html`<span
              class="conflict"
              role="img"
              aria-label=${conflicts
                .map((conflict) => formatWarning(conflict, this.language))
                .join('; ')}
              title=${formatWarning(conflicts[0], this.language)}
              >⚠</span
            >`
          : nothing}
      </div>
      ${this._renderMenu()}
      </div>
    `;
  }
}
