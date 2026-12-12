import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/rule-row';
import { ShabbatRuleRow } from '../src/rule-row';
import { t } from '../src/strings';
import type { RuleData } from '../src/types';

const rule = (over: Partial<RuleData>): RuleData => ({
  id: 'r', profile: 1, day: '1', time: '11:00:00',
  action: 'climate.turn_on',
  target: { entity_id: ['climate.salon'] },
  data: {}, condition: [], replay: { enabled: false },
  name: null, icon: null, enabled: true, color: null,
  last_outcome: null, ...over,
});

async function render(props: Record<string, unknown>) {
  const el = document.createElement('shabbat-rule-row') as HTMLElement &
    Record<string, unknown>;
  Object.assign(el, { defaults: {}, warnings: [], language: 'en', ...props });
  document.body.appendChild(el);
  await (el as unknown as { updateComplete: Promise<unknown> }).updateComplete;
  return el;
}

describe('shabbat-rule-row', () => {
  it('shows the time and the brief', async () => {
    const el = await render({ rule: rule({}) });
    const text = el.shadowRoot!.textContent!;
    expect(text).toContain('11:00');
    expect(text).toContain('climate.salon');
  });

  it('shows the name when there is one', async () => {
    const el = await render({ rule: rule({ name: 'Shabbat morning' }) });
    expect(el.shadowRoot!.textContent).toContain('Shabbat morning');
  });

  it('shows the target\'s friendly name instead of its entity id', async () => {
    const hass: any = { states: {
      'climate.salon': { state: 'off', attributes: { friendly_name: 'Living Room AC' } },
    } };
    const el = await render({ rule: rule({}), hass });
    const text = el.shadowRoot!.textContent!;
    expect(text).toContain('Living Room AC');
    expect(text).not.toContain('climate.salon');
  });

  it('falls back to the raw entity id when hass cannot resolve it', async () => {
    const el = await render({ rule: rule({}), hass: { states: {} } });
    expect(el.shadowRoot!.textContent).toContain('climate.salon');
  });

  it('gives the brief line the title\'s own look when there is no name', async () => {
    const el = await render({ rule: rule({ name: null }) });
    expect(el.shadowRoot!.querySelector('.title')).toBeNull();
    expect(el.shadowRoot!.querySelector('.brief')!.classList).toContain('promoted');
  });

  it('leaves the brief line as a caption when there IS a name', async () => {
    const el = await render({ rule: rule({ name: 'Shabbat morning' }) });
    expect(el.shadowRoot!.querySelector('.title')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('.brief')!.classList).not.toContain('promoted');
  });

  it('marks a disabled rule as disabled, not merely dim', async () => {
    const el = await render({ rule: rule({ enabled: false }) });
    expect(el.shadowRoot!.querySelector('.row')!.classList).toContain('disabled');
    expect(el.shadowRoot!.textContent).toContain('disabled');
  });

  it('shows a conflict badge when a warning names this rule', async () => {
    const el = await render({
      rule: rule({ id: 'a' }),
      warnings: [
        { kind: 'conflict', targets: ['climate.salon'], profile: 1, day: '1', time: '11:00:00', rule_ids: ['a'] },
      ],
    });
    expect(el.shadowRoot!.querySelector('.conflict')).not.toBeNull();
  });

  /**
   * The badge's existence is not the thing that matters - its text is.
   * Conflicts are warned and never auto-resolved, so the only way anyone
   * fixes one is by reading which device and which time clash. The
   * payload this card receives carries no `message` field, so a row
   * built from `warning.message` renders the literal string "undefined":
   * a badge that says a conflict exists and refuses to say what it is.
   * Asserting only that `.conflict` exists passes either way, which is
   * how that defect survived once already.
   */
  it('says which device and time conflict, in the badge and on the row', async () => {
    const el = await render({
      rule: rule({ id: 'a' }),
      warnings: [
        { kind: 'conflict', targets: ['climate.salon'], profile: 1, day: '1', time: '11:00:00', rule_ids: ['a'] },
      ],
    });

    const badge = el.shadowRoot!.querySelector('.conflict')!;
    const tooltip = badge.getAttribute('title')!;
    expect(tooltip).toContain('climate.salon');
    expect(tooltip).toContain('11:00');
    expect(tooltip).not.toContain('undefined');

    // And reachable without hovering - see the .conflict-detail line.
    const detail = el.shadowRoot!.querySelector('.conflict-detail')!;
    expect(detail).not.toBeNull();
    expect(detail.textContent).toContain('climate.salon');
    expect(detail.textContent).toContain('11:00');
    expect(detail.textContent).not.toContain('undefined');
  });

  /** Every conflict, not just the first: `unattachedWarnings` treats a
   * warning as handled the moment it names a displayed rule, so a second
   * conflict on the same row that this did not render would appear
   * nowhere at all - neither here nor in the banner. */
  it('shows every conflict naming this rule, not only the first', async () => {
    const el = await render({
      rule: rule({ id: 'a' }),
      warnings: [
        { kind: 'conflict', targets: ['climate.salon'], profile: 1, day: '1', time: '11:00:00', rule_ids: ['a'] },
        { kind: 'conflict', targets: ['climate.bedroom'], profile: 1, day: '1', time: '11:00:00', rule_ids: ['a'] },
      ],
    });
    const detail = el.shadowRoot!.querySelector('.conflict-detail')!.textContent!;
    expect(detail).toContain('climate.salon');
    expect(detail).toContain('climate.bedroom');
  });

  it('shows no conflict badge when no warning names it', async () => {
    const el = await render({
      rule: rule({ id: 'a' }),
      warnings: [
        { kind: 'conflict', targets: ['climate.salon'], profile: 1, day: '1', time: '11:00:00', rule_ids: ['b'] },
      ],
    });
    expect(el.shadowRoot!.querySelector('.conflict')).toBeNull();
  });

  // ---- what happened last time: the durable, per-rule outcome ----
  //
  // `last_run` was ONE value for the whole integration, overwritten by the
  // next rule to act, so the card could never say why *this* rule did
  // nothing. "A rule that does not fire must say why - in the logbook AND
  // on the card"; this is the card half.

  it('says a rule was blocked, and why', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'blocked', at: '2026-08-25T18:00:00+00:00',
      detail: 'condition 1 of 1 (state on input_boolean.kids) not met',
    } }) });
    const text = el.shadowRoot!.querySelector('.last-outcome')!.textContent!;
    // The exact words the logbook shows, from `_condition_block_reason`.
    // Naming the entity is the whole actionable content: a rule carrying
    // three conditions and reporting a bare "blocked" leaves the reader
    // nothing to check, on the one day they cannot investigate.
    expect(text).toContain('input_boolean.kids');
    expect(text).toContain('condition 1 of 1');
    expect(text).not.toContain('undefined');
  });

  it('says a rule was skipped as too stale to replay', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'skipped_stale', at: '2026-08-25T18:00:00+00:00',
      detail: '6:00:43 late, window 1:00:00',
    } }) });
    const text = el.shadowRoot!.querySelector('.last-outcome')!.textContent!;
    expect(text).toContain('1:00:00');
    expect(text).toContain('6:00:43');
  });

  it('says a rule failed, and names the error', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'failed', at: '2026-08-25T18:00:00+00:00',
      detail: 'RuntimeError: cloud auth expired',
    } }) });
    const text = el.shadowRoot!.querySelector('.last-outcome')!.textContent!;
    expect(text).toContain('cloud auth expired');
  });

  /**
   * Each of the four non-firing outcomes must be DISTINGUISHABLE from a
   * rule that ran. A single "last outcome" line that read the same for
   * "fired" and "blocked" would satisfy every assertion above while
   * telling the reader nothing - the exact failure the empty-conflict bug
   * was.
   */
  it('does not describe a rule that did not run the way it describes one that did', async () => {
    const lineFor = async (outcome: string) => {
      const el = await render({ rule: rule({ last_outcome: {
        outcome, at: '2026-08-25T18:00:00+00:00', detail: null,
      } }) });
      return el.shadowRoot!.querySelector('.last-outcome')!.textContent!.trim();
    };
    const lines = await Promise.all(
      ['called', 'would_call', 'failed', 'blocked', 'skipped_stale',
       'skipped_no_replay', 'skipped_superseded'].map(lineFor),
    );
    expect(new Set(lines).size).toBe(7);
    for (const line of lines) expect(line).not.toBe('');
  });

  it('spends the bad colour on faults, not on the default path', async () => {
    const classFor = async (outcome: string) => {
      const el = await render({ rule: rule({ last_outcome: {
        outcome, at: '2026-08-25T18:00:00+00:00', detail: null,
      } }) });
      return [...el.shadowRoot!.querySelector('.last-outcome')!.classList];
    };
    for (const bad of ['failed', 'blocked', 'skipped_stale']) {
      expect(await classFor(bad), bad).toContain('bad');
    }
    expect(await classFor('called')).not.toContain('bad');
    expect(await classFor('would_call')).not.toContain('bad');
    // `skipped_no_replay` is the one non-firing outcome that is NOT bad,
    // and the boundary is the point of this test. Replay is off by default
    // - the owner's explicit choice that nothing unexpected fires after a
    // restart - so every already-passed rule carries this after any
    // mid-block restart. Marking it bad paints the whole earlier half of an
    // ordinary schedule amber, every time, and a reader who sees amber on a
    // normal week learns to ignore amber. Then they miss the two above.
    //
    // `skipped_stale` stays bad because there the user ASKED for a replay
    // and gave a window, and the window was missed: a request unmet rather
    // than a setting behaving as set.
    expect(await classFor('skipped_no_replay')).not.toContain('bad');
    // Superseded is the schedule working as written, not a fault.
    expect(await classFor('skipped_superseded')).not.toContain('bad');
  });

  it('marks a diagnostic on an otherwise-successful call as bad', async () => {
    // The other half of `outcomeIsBad`, and it was unguarded: deleting the
    // `no_live_targets` clause left all 237 tests green. This is the case
    // the whole two-axis design exists for - a call that HAPPENED and
    // reported success while changing less than it claimed - so drawing it
    // as quietly as a plain success is the quiet failure this integration
    // exists to surface.
    const classesFor = async (extra: Record<string, unknown>) => {
      const el = await render({ rule: rule({ last_outcome: {
        outcome: 'called', at: '2026-08-25T18:00:00+00:00', detail: null,
        ...extra,
      } }) });
      return [...el.shadowRoot!.querySelector('.last-outcome')!.classList];
    };
    expect(await classesFor({ no_live_targets: true })).toContain('bad');
    expect(await classesFor({ unknown_targets: ['switch.typo'] }))
      .toContain('bad');
    // ...and a plain `called` with neither is still quiet, so the two
    // assertions above are about the diagnostics and not about `called`.
    expect(await classesFor({})).not.toContain('bad');
  });

  /**
   * The fourth non-firing reason, and the one a reader is most likely to
   * be hunting for: replay is off by default, so this is what a whole
   * schedule reads after an ordinary restart. It used to render nothing at
   * all, because the engine recorded nothing at all.
   *
   * Checked in both languages: `tsc` enforces that the KEY exists in `he`,
   * not that the row actually renders a translation of it.
   *
   * Asserting the LABEL, not only the server's `detail`. A first version of
   * this test checked only that the detail appeared and the row was marked
   * bad - and it stayed green with the `OUTCOME_LABELS` entry deleted,
   * because `formatOutcome` then falls back to `outcome_unknown` and
   * appends the detail regardless. So it agreed with the fix and would have
   * agreed just as readily with a row reading "Finished with no reported
   * outcome" about a rule whose reason is precisely known. Caught by
   * reverting the entry, which is why the fallback is now ruled out by name.
   */
  it('says a rule was due after a restart but had replay switched off', async () => {
    const lines: string[] = [];
    for (const language of ['en', 'he']) {
      const el = await render({ language, rule: rule({ last_outcome: {
        outcome: 'skipped_no_replay', at: '2026-08-25T18:00:00+00:00',
        detail: 'replay is switched off for this rule',
      } }) });
      const line = el.shadowRoot!.querySelector('.last-outcome')!;
      const text = line.textContent!;
      lines.push(text);
      // This outcome's OWN label, in this language...
      expect(text, language).toContain(t(language, 'outcome_skipped_no_replay'));
      // ...and not the "a newer server sent something I don't know" fallback,
      // which is what a missing OUTCOME_LABELS entry silently degrades to.
      expect(text, language).not.toContain(t(language, 'outcome_unknown'));
      // The server's own words too, the same ones the logbook row carries.
      expect(text, language).toContain('replay is switched off for this rule');
      expect(text, language).not.toContain('undefined');
      // It SAYS why, in words - and is deliberately not painted as a
      // fault. See the boundary test above: this is the default path after
      // any restart, so spending the alarm colour here would spend it on a
      // normal week and teach the reader to ignore it.
      expect([...line.classList], language).not.toContain('bad');
      // ...and not misreported as the OTHER kind of skip.
      expect(text.toLowerCase(), language).not.toContain('stale');
    }
    // `he` is a real translation, not a copy of `en` that satisfies `tsc`.
    //
    // Comparing the whole LINES could not fail: the row also renders a
    // localised timestamp ("25 Aug" vs "25 באוג׳"), so the two differ
    // whatever the labels say. That version of this assertion was itself
    // an unfailable guard, inside the test written to close another one -
    // caught by ablating the `he` label to the `en` string and watching
    // all 237 tests stay green. Compare the LABELS, which is the thing
    // actually claimed.
    expect(t('he', 'outcome_skipped_no_replay')).not.toBe(
      t('en', 'outcome_skipped_no_replay'),
    );
  });

  /**
   * `called` AND a diagnostic, at once. The call genuinely happened, so
   * the outcome is not `failed` - but one named entity silently did
   * nothing, and a row saying only "fired" is precisely the quiet failure
   * this integration exists to prevent. So the two compose rather than
   * one displacing the other.
   */
  it('says a rule fired and still names the entity that does not exist', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'called', at: '2026-08-25T18:00:00+00:00', detail: null,
      unknown_targets: ['light.typo'],
    } }) });
    const line = el.shadowRoot!.querySelector('.last-outcome')!;
    expect(line.textContent).toContain('light.typo');
    // Not silently promoted to a failure, and not silently a plain success.
    expect([...line.classList]).toContain('bad');
  });

  it('says a rule fired and reached nothing, without calling it a failure', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'called', at: '2026-08-25T18:00:00+00:00', detail: null,
      no_live_targets: true,
    } }) });
    const text = el.shadowRoot!.querySelector('.last-outcome')!.textContent!;
    expect(text).toContain('reached no entity that exists');
    // The wording the engine and the logbook already use for this - NOT
    // the word "failed", which would blame a typo that is not there.
    expect(text.toLowerCase()).not.toContain('failed');
  });

  /**
   * A total miss already reads "no such entity: ..." in `detail`, because
   * that is what the engine puts in the failed result's `error`. Saying it
   * twice on one line is how the logbook's own de-duplication earned its
   * comment; the card must not reintroduce it.
   */
  it('does not say "no such entity" twice when the detail already says it', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'failed', at: '2026-08-25T18:00:00+00:00',
      detail: 'no such entity: light.typo',
      unknown_targets: ['light.typo'],
    } }) });
    const text = el.shadowRoot!.querySelector('.last-outcome')!.textContent!;
    expect(text.match(/no such entity/g)!).toHaveLength(1);
  });

  it('says WHEN it happened, so last week cannot pass for tonight', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'blocked', at: '2026-08-25T18:00:00+00:00', detail: 'nope',
    } }) });
    const when = el.shadowRoot!.querySelector('.last-outcome-at');
    expect(when).not.toBeNull();
    expect(when!.textContent!.trim()).not.toBe('');
  });

  it('shows no timestamp at all rather than "Invalid Date"', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'blocked', at: 'not-a-timestamp', detail: 'nope',
    } }) });
    expect(el.shadowRoot!.querySelector('.last-outcome-at')).toBeNull();
    // ...and the verdict itself still renders: a bad timestamp must not
    // take the reason down with it.
    expect(el.shadowRoot!.textContent).toContain('nope');
  });

  it('still says something for an outcome it does not recognise', async () => {
    const el = await render({ rule: rule({ last_outcome: {
      outcome: 'invented_by_a_newer_server',
      at: '2026-08-25T18:00:00+00:00', detail: null,
    } }) });
    const text = el.shadowRoot!.querySelector('.last-outcome')!.textContent!;
    expect(text.trim()).not.toBe('');
    expect(text).not.toContain('undefined');
  });

  it('says nothing at all for a rule that has never run', async () => {
    const el = await render({ rule: rule({ last_outcome: null }) });
    expect(el.shadowRoot!.querySelector('.last-outcome')).toBeNull();
  });

  // ---- the row is the sole entry point to authoring - it must be
  // operable without a pointer, not just tappable ----

  it('is a focusable, announced control - not a bare div with a click handler', async () => {
    const el = await render({ rule: rule({}) });
    const row = el.shadowRoot!.querySelector('.row') as HTMLElement;
    expect(row.getAttribute('tabindex')).toBe('0');
    expect(row.getAttribute('role')).toBe('button');
  });

  it('opens on Enter as well as on a tap', async () => {
    const el = await render({ rule: rule({ id: 'a' }) });
    const row = el.shadowRoot!.querySelector('.row') as HTMLElement;

    let detail: { rule?: { id: string } } | null = null;
    el.addEventListener('rule-open', (event: Event) => {
      detail = (event as CustomEvent).detail;
    });

    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }),
    );

    expect(detail).not.toBeNull();
    expect((detail as any).rule.id).toBe('a');
  });

  it('opens on Space as well', async () => {
    const el = await render({ rule: rule({ id: 'a' }) });
    const row = el.shadowRoot!.querySelector('.row') as HTMLElement;

    let count = 0;
    el.addEventListener('rule-open', () => { count += 1; });

    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true, composed: true }),
    );

    expect(count).toBe(1);
  });

  it('does not open on an unrelated key', async () => {
    const el = await render({ rule: rule({ id: 'a' }) });
    const row = el.shadowRoot!.querySelector('.row') as HTMLElement;

    let count = 0;
    el.addEventListener('rule-open', () => { count += 1; });

    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true }),
    );

    expect(count).toBe(0);
  });
});

describe('the row-level enable/disable toggle', () => {
  it('renders a compact boolean selector for a writer', async () => {
    const el = await render({ rule: rule({}), canWrite: true });
    const sel = el.shadowRoot!.querySelector('ha-selector.row-toggle') as any;
    expect(sel).not.toBeNull();
    expect(sel.selector).toEqual({ boolean: {} });
    expect(sel.value).toBe(true);
  });

  it('offers no toggle to a read-only user', async () => {
    const el = await render({ rule: rule({}), canWrite: false });
    expect(el.shadowRoot!.querySelector('ha-selector.row-toggle')).toBeNull();
  });

  it('hands the row-toggle ha-selector the row\'s hass, like every other selector in this codebase', async () => {
    const hass = {};
    const el = await render({ rule: rule({}), canWrite: true, hass }) as any;
    const sel = el.shadowRoot!.querySelector('ha-selector.row-toggle') as any;
    expect(sel).not.toBeNull();
    expect(sel.hass).toBe(el.hass);
  });

  it('fires rule-toggle-enabled naming the whole rule, not just its id', async () => {
    const el = await render({ rule: rule({ id: 'a', enabled: true }), canWrite: true });
    let detail: any = null;
    el.addEventListener('rule-toggle-enabled', (e: Event) => {
      detail = (e as CustomEvent).detail;
    });
    const sel = el.shadowRoot!.querySelector('ha-selector.row-toggle') as any;
    sel.dispatchEvent(new CustomEvent('value-changed', { detail: { value: false } }));
    expect(detail.rule.id).toBe('a');
  });

  it('does not open the dialog when the toggle is used', async () => {
    const el = await render({ rule: rule({ id: 'a' }), canWrite: true });
    let opened = false;
    el.addEventListener('rule-open', () => { opened = true; });
    const sel = el.shadowRoot!.querySelector('ha-selector.row-toggle') as any;
    sel.dispatchEvent(new CustomEvent('click', { bubbles: true, composed: true }));
    expect(opened).toBe(false);
  });

  it('shows a per-row error when the toggle write is rejected', async () => {
    const el = await render({
      rule: rule({}), canWrite: true, toggleError: 'That did not go through.',
    });
    expect(el.shadowRoot!.textContent).toContain('That did not go through.');
  });
});

describe('shabbat-rule-row mobile layout', () => {
  it('is a time | body | switch grid, so long text wraps in its own column', () => {
    // The old phone layout unwrapped .body (display: contents) into a
    // wrapping flex row, which put a long title on a line of its own
    // below the switch. In a grid the body keeps its column at any width.
    const cssText = (ShabbatRuleRow.styles as unknown as { cssText: string }).cssText;
    expect(cssText).toContain('grid-template-columns: auto minmax(0, 1fr) auto');
    expect(cssText).not.toContain('display: contents');
  });

  describe('row menu', () => {
    afterEach(() => { vi.useRealTimers(); });

    const menu = (el: HTMLElement) => el.shadowRoot!.querySelector('.menu');
    const rowOf = (el: HTMLElement) => el.shadowRoot!.querySelector('.row') as HTMLElement;

    it('opens on right-click and deletes from the menu', async () => {
      const el = await render({ rule: rule({}), canWrite: true });
      const deleted = vi.fn();
      const opened = vi.fn();
      el.addEventListener('rule-delete', deleted);
      el.addEventListener('rule-open', opened);
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      rowOf(el).dispatchEvent(event);
      await (el as any).updateComplete;
      expect(event.defaultPrevented).toBe(true);
      expect(menu(el)).not.toBeNull();

      (el.shadowRoot!.querySelector('.menu-delete') as HTMLElement).click();
      await (el as any).updateComplete;
      expect(deleted).toHaveBeenCalledTimes(1);
      expect(deleted.mock.calls[0][0].detail.rule.id).toBe('r');
      expect(opened).not.toHaveBeenCalled();
      expect(menu(el)).toBeNull();
    });

    it('opens on a long touch, and the click after it does not open the dialog', async () => {
      vi.useFakeTimers();
      const el = await render({ rule: rule({}), canWrite: true });
      const opened = vi.fn();
      el.addEventListener('rule-open', opened);
      rowOf(el).dispatchEvent(new PointerEvent('pointerdown', {
        pointerType: 'touch', clientX: 20, clientY: 20, bubbles: true,
      }));
      vi.advanceTimersByTime(600);
      await (el as any).updateComplete;
      expect(menu(el)).not.toBeNull();
      rowOf(el).click();
      expect(opened).not.toHaveBeenCalled();
    });

    it('a short tap still opens the dialog, not the menu', async () => {
      vi.useFakeTimers();
      const el = await render({ rule: rule({}), canWrite: true });
      const opened = vi.fn();
      el.addEventListener('rule-open', opened);
      rowOf(el).dispatchEvent(new PointerEvent('pointerdown', {
        pointerType: 'touch', clientX: 20, clientY: 20, bubbles: true,
      }));
      vi.advanceTimersByTime(100);
      rowOf(el).dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      vi.advanceTimersByTime(1000);
      rowOf(el).click();
      await (el as any).updateComplete;
      expect(menu(el)).toBeNull();
      expect(opened).toHaveBeenCalledTimes(1);
    });

    it('closes when tapping outside it', async () => {
      const el = await render({ rule: rule({}), canWrite: true });
      rowOf(el).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await (el as any).updateComplete;
      (el.shadowRoot!.querySelector('.menu-backdrop') as HTMLElement).click();
      await (el as any).updateComplete;
      expect(menu(el)).toBeNull();
    });

    it('offers no menu to a read-only user, and leaves the browser menu alone', async () => {
      const el = await render({ rule: rule({}), canWrite: false });
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      rowOf(el).dispatchEvent(event);
      await (el as any).updateComplete;
      expect(event.defaultPrevented).toBe(false);
      expect(menu(el)).toBeNull();
    });
  });
});

describe('shabbat-rule-row problems (issue #3)', () => {
  it('shows what Home Assistant would refuse, inline', async () => {
    const el = await render({ rule: rule({
      problems: ["'night' is not accepted by climate.set_temperature"],
    }) });
    const box = el.shadowRoot!.querySelector('.problems');
    expect(box).not.toBeNull();
    expect(box!.textContent).toContain("'night' is not accepted");
    expect(box!.textContent).toContain(t('en', 'rule_problems'));
  });

  it('shows nothing for a rule with no problems', async () => {
    const el = await render({ rule: rule({ problems: [] }) });
    expect(el.shadowRoot!.querySelector('.problems')).toBeNull();
  });

  it('shows nothing when the server sent no problems field at all', async () => {
    const el = await render({ rule: rule({}) });
    expect(el.shadowRoot!.querySelector('.problems')).toBeNull();
  });
});
