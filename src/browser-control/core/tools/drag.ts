// One mouse gesture between two elements. Scrolling and waiting end before the first mouse event.
import { LayerError } from '../../protocol/errors';
import type { DragArgs } from '../../protocol/schemas';
import type { GuardReport, ProbeState } from '../../probe';
import { checkCancelled } from '../controller';
import type { ToolContext, ToolOutcome } from '../controller';
import type { Point } from '../geometry';
import { hitTest, waitForActionable } from '../interaction/actionability';
import type { Actionable } from '../interaction/actionability';
import { withEvidence } from '../interaction/evidence';
import { afterInput, confirmGate } from '../interaction/gate';
import type { GateResult } from '../interaction/gate';
import { armGuards, readGuards, sendRaced, stillJudged, watchDialog } from '../interaction/pointer';
import type { PointerOutcome } from '../interaction/pointer';
import { preflightNavigation } from '../interaction/preflight';
import type { ResolvedTarget } from '../interaction/resolve';
import { sendWithheld } from '../interaction/withheld';
import { assertNoModal, FRAME_TAGS, sensitivity, withTarget } from './act';
import { withPageState } from './navigate';

interface Endpoint extends Actionable {
  element: ResolvedTarget;
  gate: GateResult;
}

export async function drag(ctx: ToolContext, args: DragArgs): Promise<ToolOutcome> {
  assertNoModal(ctx);
  return withTarget(ctx, args.target, source =>
    withTarget(ctx, args.to, async destination => {
      if (
        source.frame.frameId !== destination.frame.frameId ||
        source.record.backendNodeId === destination.record.backendNodeId
      ) {
        throw new LayerError('INVALID_ARGUMENT', 'Drag needs two different elements in the same frame.');
      }
      const description = `${source.description} → ${destination.description}`;
      const prepare = async (element: ResolvedTarget): Promise<Endpoint> => {
        const action = await waitForActionable(ctx, element, { pointer: true, budgetMs: args.timeoutMs });
        if (FRAME_TAGS.includes(action.state.tag) || !action.state.visible) {
          throw new LayerError('NOT_INTERACTABLE', 'Drag needs visible elements, not frames or hidden inputs.');
        }
        const { frame, objectId, record } = element;
        await preflightNavigation(ctx, frame, objectId, 'activate', element.description);
        const gate = await confirmGate(ctx, {
          action: 'drag',
          mode: 'activate',
          intent: args.intent,
          description,
          frame,
          objectId,
          name: record.print.name,
          shown: record.print.shown,
          role: record.print.role,
        });
        return { ...action, element, gate };
      };
      const from = await prepare(source);
      const to = await prepare(destination);
      if (from.point.x === to.point.x && from.point.y === to.point.y) {
        throw new LayerError('NOT_INTERACTABLE', 'Both elements have the same drag point.');
      }
      // The second scroll or a confirmation may have moved either endpoint.
      await checkEndpoints(ctx, from, to, true);
      const { outcome, evidence } = await withEvidence(ctx, source, args.expect, {}, () => dispatchDrag(ctx, from, to));
      return withPageState(ctx, args.observe, {
        receipt: {
          action: 'drag',
          target: `[${source.record.ref}] ${description}`,
          mechanism: 'pointer',
          dispatched: outcome.dispatched,
          reachedTarget: outcome.reachedTarget,
          effect: evidence.effect,
          postcondition: evidence.postcondition,
          navigation: evidence.navigation,
          newTab: evidence.newTab,
          downloads: evidence.downloads,
          ...sensitivity(to.gate.category ? to.gate : from.gate),
        },
        data: { from: from.point, to: to.point },
      });
    }),
  );
}

async function checkEndpoints(ctx: ToolContext, from: Endpoint, to: Endpoint, beforePress: boolean) {
  for (const { element, gate, localPoint, chain } of [from, to]) {
    const state = await ctx.tab().probe!.call<ProbeState>(element.frame, element.objectId, 'state');
    if (!state.connected || !state.enabled || !state.visible) {
      throw new LayerError('TARGET_CHANGED', `${element.description} is no longer available for the drag.`);
    }
    await stillJudged(ctx, element, gate, 'the drag');
    if (beforePress) await hitTest(ctx, element, localPoint, chain);
  }
  if (!beforePress) {
    // A sortable widget can move the dragged element over the drop point. Both are known and checked above.
    try {
      await hitTest(ctx, to.element, to.localPoint, to.chain);
    } catch (error) {
      if (!(error instanceof LayerError) || error.code !== 'OBSCURED') throw error;
      await hitTest(ctx, from.element, to.localPoint, to.chain);
    }
  }
  checkCancelled(ctx);
}

/** Include intermediate moves even for neighbouring rows: widgets often start dragging only after a threshold. */
export function dragPath(from: Point, to: Point): Point[] {
  const steps = 12;
  return Array.from({ length: steps }, (_, i) => ({
    x: from.x + ((to.x - from.x) * (i + 1)) / steps,
    y: from.y + ((to.y - from.y) * (i + 1)) / steps,
  }));
}

async function dispatchDrag(ctx: ToolContext, from: Endpoint, to: Endpoint): Promise<PointerOutcome> {
  const { cdp } = await ctx.attach();
  const tab = ctx.tab();
  const source = from.element;
  checkCancelled(ctx);
  const ancestors = await armGuards(ctx, source, to.element);
  const dialog = watchDialog(cdp);
  const send = (event: object) => sendRaced(cdp, event, dialog.opened);
  const left = { button: 'left', buttons: 1 };
  let point = from.point;
  let down = false;
  let guardsRead = false;
  const cancelRelease = async () => {
    await sendWithheld(tab, 'pointer', () =>
      cdp.send(undefined, 'Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, ...point }),
    );
    return 'The interrupted drag was not completed.';
  };
  try {
    tab.actionSeq++;
    const move = await send({ type: 'mouseMoved', ...point });
    if ('dialog' in move) throw new LayerError('MODAL_PENDING', 'A dialog opened before the press.');
    await checkEndpoints(ctx, from, to, true);
    if (!(await tab.probe!.callGlobal<boolean>(source.frame, 'renewGuard'))) {
      throw new LayerError('INTERCEPTED', 'The drag guard expired before the press.');
    }
    down = true;
    const press = await send({ type: 'mousePressed', ...left, ...point, clickCount: 1 });
    if ('dialog' in press) throw new LayerError('MODAL_PENDING', 'A dialog opened on the press.');
    const guard = await tab.probe!.callGlobal<GuardReport>(source.frame, 'readGuard');
    if (guard.verdict !== 'passed') throw new LayerError('INTERCEPTED', 'The press did not reach the drag source.');
    for (const next of dragPath(from.point, to.point)) {
      checkCancelled(ctx);
      point = next;
      const step = await send({ type: 'mouseMoved', ...left, ...point });
      if ('dialog' in step) throw new LayerError('MODAL_PENDING', 'A dialog interrupted the drag.');
    }
    await checkEndpoints(ctx, from, to, false);
    if (!(await tab.probe!.callGlobal<boolean>(source.frame, 'renewGuard'))) {
      throw new LayerError('INTERCEPTED', 'The drag guard expired before release.');
    }
    down = false;
    const release = await send({ type: 'mouseReleased', button: 'left', buttons: 0, ...point, clickCount: 1 });
    if ('dialog' in release) return { dispatched: true, dialog: release.dialog };
    const guards = await readGuards(ctx, source, ancestors);
    guardsRead = true;
    if (guards.own.verdict === 'cancelled' || guards.ancestor || !guards.own.seen.includes('mouseup')) {
      throw new LayerError('INTERCEPTED', 'The drag release did not reach the expected element.', { delivered: true });
    }
    return { dispatched: true, reachedTarget: true };
  } catch (error) {
    if (down) {
      if (tab.dialog) tab.pendingRelease = cancelRelease;
      else await cancelRelease().catch(() => undefined);
    }
    if (error instanceof Error && error.name === 'CdpTimeoutError') return { dispatched: 'unknown' };
    if (error instanceof LayerError && error.code === 'CANCELLED') {
      throw new LayerError('CANCELLED', 'The drag was cancelled after the pointer moved.', {
        delivered: true,
        hint: 'Check the page before acting again.',
      });
    }
    throw afterInput(error, true, down ? 'The drag stopped after the press.' : 'The pointer may have moved.');
  } finally {
    dialog.dispose();
    if (!guardsRead && !tab.dialog) await readGuards(ctx, source, ancestors).catch(() => null);
  }
}
