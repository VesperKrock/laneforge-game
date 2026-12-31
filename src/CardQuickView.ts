import { shortCardEffect } from './CardGuide';
import type { GuideCard } from './CardGuide';
import { findSupportCard } from './game/UnitBuild';

const selector = '[data-card-quick]';
const popupId = 'card-quick-view';
type Source = 'hover' | 'focus' | 'button';

export function cardQuickButton(card: GuideCard): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'setup-button card-quick-button';
  button.dataset.cardQuickButton = '';
  button.setAttribute('aria-label', `Xem nhanh #${card.definition.sourceStt} ${card.definition.name}`);
  button.setAttribute('aria-controls', popupId);
  button.setAttribute('aria-expanded', 'false');
  button.textContent = 'ⓘ';
  return button;
}

export function initCardQuickView() {
  const popup = document.createElement('div');
  popup.id = popupId;
  popup.setAttribute('role', 'tooltip');
  popup.setAttribute('popover', 'manual');
  const name = document.createElement('strong'), effect = document.createElement('p');
  popup.append(name, effect);
  document.body.append(popup);
  let pending: ReturnType<typeof setTimeout> | undefined;
  let owner: HTMLElement | undefined, described: HTMLElement | undefined, source: Source | undefined;
  const quickButton = (node?: HTMLElement) => node?.querySelector<HTMLButtonElement>('[data-card-quick-button]');

  function dismiss() {
    clearTimeout(pending);
    pending = undefined;
    if (popup.matches(':popover-open')) popup.hidePopover();
    if (described) {
      const rest = (described.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== popupId);
      if (rest.length) described.setAttribute('aria-describedby', rest.join(' '));
      else described.removeAttribute('aria-describedby');
    }
    quickButton(owner)?.setAttribute('aria-expanded', 'false');
    owner = described = source = undefined;
  }

  function position(target: HTMLElement) {
    const screen = window.visualViewport;
    const left = (screen?.offsetLeft ?? 0) + 8, top = (screen?.offsetTop ?? 0) + 8;
    const right = left + (screen?.width ?? innerWidth) - 16, bottom = top + (screen?.height ?? innerHeight) - 16;
    const rect = target.getBoundingClientRect();
    if (!target.isConnected || !rect.width || rect.bottom < top || rect.top > bottom || rect.right < left || rect.left > right) {
      dismiss();
      return;
    }
    popup.style.maxWidth = `${Math.max(0, right - left)}px`;
    popup.style.maxHeight = '';
    const { width, height: fullHeight } = popup.getBoundingClientRect();
    const x = Math.min(Math.max(rect.left, left), right - width);
    const region = target.closest('dialog[open]') ?? document;
    const protectedBounds = Array.from(region.querySelectorAll('#game-tabs, .workshop-footer, .card-library-header, .card-library-tools'),
      control => control.getBoundingClientRect()).filter(bounds => bounds.height > 0);
    let topEdge = top, bottomEdge = bottom;
    for (const bounds of protectedBounds) {
      if (bounds.right <= x || bounds.left >= x + width) continue;
      if (bounds.bottom <= rect.top) topEdge = Math.max(topEdge, bounds.bottom + 4);
      if (bounds.top >= rect.bottom) bottomEdge = Math.min(bottomEdge, bounds.top - 4);
    }
    const above = rect.top - topEdge - 6, below = bottomEdge - rect.bottom - 6;
    if (Math.max(above, below) < fullHeight) {
      const leftRoom = rect.left - left - 6, rightRoom = right - rect.right - 6;
      const sideRoom = Math.max(leftRoom, rightRoom);
      if (sideRoom >= Math.min(240, width)) {
        popup.style.maxWidth = `${sideRoom}px`;
        const side = popup.getBoundingClientRect();
        const sideLeft = leftRoom >= rightRoom ? rect.left - side.width - 6 : rect.right + 6;
        const sideTop = Math.max(top, Math.min(rect.top, bottom - side.height));
        const coversControl = protectedBounds.some(bounds => bounds.left < sideLeft + side.width && bounds.right > sideLeft
          && bounds.top < sideTop + side.height && bounds.bottom > sideTop);
        if (!coversControl && sideTop + side.height <= bottom) {
          popup.style.left = `${sideLeft}px`;
          popup.style.top = `${sideTop}px`;
          return;
        }
        popup.style.maxWidth = `${right - left}px`;
      }
    }
    if (above < 48 && below < 48) {
      topEdge = top;
      bottomEdge = bottom;
    }
    const roomAbove = rect.top - topEdge - 6, roomBelow = bottomEdge - rect.bottom - 6;
    popup.style.maxHeight = `${Math.max(0, roomAbove, roomBelow)}px`;
    const { height } = popup.getBoundingClientRect();
    popup.style.left = `${x}px`;
    popup.style.top = `${roomAbove >= height || roomAbove > roomBelow ? Math.max(topEdge, rect.top - height - 6) : rect.bottom + 6}px`;
  }

  function show(target: HTMLElement, trigger: HTMLElement, how: Source) {
    dismiss();
    const card = findSupportCard(target.dataset.cardQuick);
    if (!card || !target.isConnected || !target.getClientRects().length) return;
    (target.closest('dialog[open]') ?? document.body).append(popup);
    name.textContent = `#${card.definition.sourceStt} ${card.definition.name}`;
    effect.textContent = shortCardEffect(card);
    popup.showPopover();
    owner = target;
    source = how;
    described = trigger;
    const ids = (trigger.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    trigger.setAttribute('aria-describedby', [...ids, popupId].join(' '));
    if (how === 'button') quickButton(target)?.setAttribute('aria-expanded', 'true');
    position(target);
  }

  const anchor = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>(selector) : null;
  document.addEventListener('pointerover', event => {
    const target = anchor(event.target);
    if (event.pointerType !== 'mouse' || !target || target === anchor(event.relatedTarget) || (owner === target && source !== 'hover')) return;
    dismiss();
    pending = setTimeout(() => show(target, quickButton(target) ?? target, 'hover'), 250);
  });
  document.addEventListener('pointerout', event => {
    if (event.pointerType === 'mouse' && anchor(event.target) !== anchor(event.relatedTarget) && (pending || source === 'hover')) dismiss();
  });
  document.addEventListener('focusin', event => {
    const trigger = event.target;
    const target = anchor(trigger);
    if (target && trigger instanceof HTMLElement && trigger.matches(':focus-visible')) show(target, trigger, 'focus');
  });
  document.addEventListener('focusout', event => {
    if (event.target === described && source !== 'hover') dismiss();
  });
  document.addEventListener('click', event => {
    const target = anchor(event.target);
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-card-quick-button]') : null;
    if (target && button) {
      event.preventDefault();
      event.stopPropagation();
      if (owner === target && source === 'button') dismiss();
      else show(target, button, 'button');
    } else if (!popup.contains(event.target as Node)) dismiss();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (owner || pending)) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  }, true);
  document.addEventListener('scroll', event => {
    if (event.target === popup || !owner) return;
    if (event.target instanceof Element && event.target.contains(owner)) {
      const box = event.target.getBoundingClientRect(), item = owner.getBoundingClientRect();
      if (item.bottom < box.top || item.top > box.bottom) { dismiss(); return; }
    }
    position(owner);
  }, true);
  document.addEventListener('close', dismiss, true);
  window.addEventListener('resize', dismiss);
  window.visualViewport?.addEventListener('resize', dismiss);
  return dismiss;
}
