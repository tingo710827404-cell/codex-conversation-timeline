// ==UserScript==
// @name         Codex Conversation Timeline
// @namespace    https://github.com/BigPizzaV3/CodexPlusPlus
// @version      1.0.0
// @description  Adds a right-side timeline of user prompts to Codex/ChatGPT conversations.
// @author       Codex
// @license      MIT
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @match        https://codex.openai.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  "use strict";

  const VERSION = "1.0.0";
  const enabledStorageKey = "codexConversationTimeline.enabled";
  const classPrefix = "codex-conversation-timeline-lite";
  const styleId = `${classPrefix}-style`;
  const timelineClass = `${classPrefix}-rail`;
  const trackClass = `${classPrefix}-track`;
  const markerClass = `${classPrefix}-marker`;
  const tooltipClass = `${classPrefix}-tooltip`;
  const targetClass = `${classPrefix}-target`;
  const activeClass = `${classPrefix}-active`;
  const questionLimit = 40;
  const minTopPercent = 2;
  const maxTopPercent = 98;
  const maxMarkerGapPercent = 3.5;

  if (window.CodexConversationTimeline?.destroy) {
    window.CodexConversationTimeline.destroy();
  }

  const nodeIds = new WeakMap();
  let nextNodeId = 1;
  const state = {
    enabled: readEnabled(),
    observer: null,
    scanTimer: 0,
    resizeRaf: 0,
    lastSignature: "",
    destroyed: false,
  };

  function readEnabled() {
    try {
      const stored = localStorage.getItem(enabledStorageKey);
      if (stored === "false") return false;
      if (stored === "true") return true;
    } catch (_) {}
    return true;
  }

  function writeEnabled(enabled) {
    try {
      localStorage.setItem(enabledStorageKey, enabled ? "true" : "false");
    } catch (_) {}
  }

  function installStyle() {
    const existing = document.getElementById(styleId);
    if (existing?.dataset.version === VERSION) return;
    existing?.remove();

    const style = document.createElement("style");
    style.id = styleId;
    style.dataset.version = VERSION;
    style.textContent = `
      .${timelineClass} {
        position: fixed;
        top: var(--cctl-top, 84px);
        right: var(--cctl-right, 12px);
        bottom: var(--cctl-bottom, 40px);
        width: 28px;
        z-index: 2147482500;
        pointer-events: none;
      }
      .${trackClass} {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 50%;
        width: 2px;
        transform: translateX(-50%);
        border-radius: 999px;
        background: rgba(156, 163, 175, 0.58);
      }
      .${markerClass} {
        position: absolute;
        left: 50%;
        width: 12px;
        height: 12px;
        padding: 0;
        border: 0;
        border-radius: 999px;
        transform: translate(-50%, -50%);
        background: #d1d5db;
        box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.92), 0 3px 8px rgba(17, 24, 39, 0.18);
        cursor: pointer;
        pointer-events: auto;
      }
      .${markerClass}:hover,
      .${markerClass}:focus-visible,
      .${markerClass}.${activeClass} {
        background: #6b7280;
        outline: none;
      }
      .${tooltipClass} {
        position: absolute;
        right: 22px;
        top: 50%;
        box-sizing: border-box;
        width: max-content;
        max-width: min(340px, calc(100vw - 84px));
        transform: translateY(-50%);
        border-radius: 8px;
        background: rgba(63, 63, 70, 0.94);
        color: #ffffff;
        font: 600 13px/18px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        padding: 10px 12px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
      }
      .${markerClass}:hover .${tooltipClass},
      .${markerClass}:focus-visible .${tooltipClass} {
        opacity: 1;
        visibility: visible;
      }
      .${targetClass} {
        animation: cctl-pulse 1.2s ease-out;
      }
      @keyframes cctl-pulse {
        0% { box-shadow: 0 0 0 0 rgba(16, 163, 127, 0.35); }
        100% { box-shadow: 0 0 0 14px rgba(16, 163, 127, 0); }
      }
    `;
    document.documentElement.appendChild(style);
  }

  function extensionUiSelector() {
    return [
      `.${timelineClass}`,
      ".codex-conversation-timeline",
      ".codex-delete-toast",
      ".codex-delete-confirm-overlay",
      ".codex-plus-modal-overlay",
      ".codex-project-move-overlay",
      ".codex-service-tier-badge",
      ".codex-zed-remote-button",
      ".codex-zed-remote-toast",
      "#codex-plus-menu",
    ].join(", ");
  }

  function isExtensionUiNode(node) {
    return !!node?.closest?.(extensionUiSelector());
  }

  function conversationRoot() {
    return document.querySelector(".thread-scroll-container")
      || document.querySelector("main")
      || document.querySelector('[role="main"]');
  }

  function questionSelector() {
    return [
      '[data-message-author-role="user"]',
      '[data-testid="conversation-turn"][data-message-author-role="user"]',
      '[data-testid="conversation-turn"] [data-message-author-role="user"]',
      '[class*="user-message"]',
      '[class*="UserMessage"]',
    ].join(", ");
  }

  function nodeOrAncestorLooksLikeCodexUserBubble(node) {
    if (node?.nodeType !== 1) return false;
    const className = String(node.className || "");
    if (className.includes("bg-token-foreground/5") && node.parentElement?.classList?.contains("items-end")) {
      return true;
    }
    const bubble = node.closest?.("[class*='bg-token-foreground/5']");
    return !!bubble?.parentElement?.classList?.contains("items-end");
  }

  function questionCandidates(root) {
    const explicit = Array.from(root.querySelectorAll(questionSelector()));
    const codexBubbles = Array.from(root.querySelectorAll(".group.flex.w-full.flex-col.items-end.justify-end.gap-1"))
      .flatMap((group) => Array.from(group.children)
        .filter((child) => String(child.className || "").includes("bg-token-foreground/5")));
    return [...explicit, ...codexBubbles];
  }

  function visibleNode(node) {
    if (!node?.isConnected) return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 || !!node.textContent?.trim();
  }

  function extractQuestionText(node) {
    const clone = node.cloneNode(true);
    clone.querySelectorAll("button, svg, [aria-hidden='true'], .sr-only").forEach((child) => child.remove());
    return clone.textContent.replace(/\s+/g, " ").trim();
  }

  function timelineNodeId(node) {
    if (!nodeIds.has(node)) {
      nodeIds.set(node, String(nextNodeId));
      nextNodeId += 1;
    }
    return nodeIds.get(node);
  }

  function timelineQuestions() {
    const root = conversationRoot();
    if (!root) return [];

    const seen = new Set();
    return questionCandidates(root).flatMap((node) => {
      if (node.closest("[data-app-action-sidebar-thread-id]")) return [];
      if (isExtensionUiNode(node)) return [];
      if (!node.matches?.(questionSelector()) && !nodeOrAncestorLooksLikeCodexUserBubble(node)) return [];

      const target = node.closest('[data-testid="conversation-turn"]')
        || node.closest('[data-message-author-role="user"]')
        || node;
      if (seen.has(target)) return [];
      seen.add(target);
      if (!visibleNode(target)) return [];

      const text = extractQuestionText(node);
      if (!text) return [];
      return [{ node: target, text, nodeId: timelineNodeId(target) }];
    });
  }

  function timelineViewportTop(scroller) {
    if (scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body) {
      return 0;
    }
    return scroller.getBoundingClientRect().top;
  }

  function scrollableHeight(scroller) {
    return Math.max(1, scroller.scrollHeight - scroller.clientHeight);
  }

  function nearestScroller(node) {
    for (let current = node; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (/(auto|scroll)/.test(style.overflowY) && current.scrollHeight > current.clientHeight) {
        return current;
      }
    }
    return document.querySelector(".thread-scroll-container")
      || document.scrollingElement
      || document.documentElement;
  }

  function rawMarkerTop(question, scroller) {
    const offset = scroller.scrollTop + question.node.getBoundingClientRect().top - timelineViewportTop(scroller);
    const percent = (offset / scrollableHeight(scroller)) * 100;
    return Math.max(minTopPercent, Math.min(maxTopPercent, percent));
  }

  function markerTops(questions, scroller) {
    if (questions.length <= 1) return [50];
    const minGap = Math.min(
      maxMarkerGapPercent,
      (maxTopPercent - minTopPercent) / Math.max(questions.length - 1, 1),
    );
    const tops = questions.map((question) => rawMarkerTop(question, scroller));
    for (let index = 1; index < tops.length; index += 1) {
      tops[index] = Math.max(tops[index], tops[index - 1] + minGap);
    }
    for (let index = tops.length - 1; index >= 0; index -= 1) {
      const maxForIndex = maxTopPercent - ((tops.length - 1 - index) * minGap);
      tops[index] = Math.min(tops[index], maxForIndex);
    }
    return tops.map((top) => Math.max(minTopPercent, Math.min(maxTopPercent, top)));
  }

  function truncateQuestion(text) {
    const normalized = String(text || "").replace(/\s+/g, " ").trim();
    const chars = Array.from(normalized);
    if (chars.length <= questionLimit) return normalized;
    return `${chars.slice(0, questionLimit).join("")}...`;
  }

  function prepareQuestions(questions) {
    if (questions.length === 0) return [];
    const scroller = nearestScroller(questions[0].node);
    const tops = markerTops(questions, scroller);
    return questions.map((question, index) => ({
      ...question,
      markerTop: Number(tops[index].toFixed(3)),
    }));
  }

  function removeTimeline() {
    document.querySelectorAll(`.${timelineClass}`).forEach((node) => node.remove());
    state.lastSignature = "";
  }

  function alignTimeline(container, scroller) {
    if (!container || !scroller) return;
    if (scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body) {
      container.style.setProperty("--cctl-top", "84px");
      container.style.setProperty("--cctl-bottom", "40px");
      return;
    }
    const rect = scroller.getBoundingClientRect();
    if (!Number.isFinite(rect.top) || !Number.isFinite(rect.bottom) || rect.height < 80) {
      container.style.setProperty("--cctl-top", "84px");
      container.style.setProperty("--cctl-bottom", "40px");
      return;
    }
    const top = Math.max(64, Math.round(rect.top + 8));
    const bottom = Math.max(24, Math.round(window.innerHeight - rect.bottom + 8));
    container.style.setProperty("--cctl-top", `${top}px`);
    container.style.setProperty("--cctl-bottom", `${bottom}px`);
  }

  function scrollToQuestion(node) {
    const scroller = nearestScroller(node);
    const nodeRect = node.getBoundingClientRect();
    const nextTop = scroller.scrollTop
      + nodeRect.top
      - timelineViewportTop(scroller)
      - (scroller.clientHeight / 2)
      + (nodeRect.height / 2);
    scroller.scrollTo({ top: nextTop, behavior: "smooth" });
  }

  function highlightQuestion(node) {
    node.classList.remove(targetClass);
    void node.offsetWidth;
    node.classList.add(targetClass);
    clearTimeout(node.__codexConversationTimelineLiteHighlightTimer);
    node.__codexConversationTimelineLiteHighlightTimer = setTimeout(() => {
      node.classList.remove(targetClass);
    }, 1300);
  }

  function createMarker(question) {
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = markerClass;
    marker.style.top = `${question.markerTop}%`;
    marker.setAttribute("aria-label", `Jump to: ${truncateQuestion(question.text)}`);

    const tooltip = document.createElement("span");
    tooltip.className = tooltipClass;
    tooltip.id = `${classPrefix}-tooltip-${question.nodeId}`;
    tooltip.setAttribute("role", "tooltip");
    tooltip.textContent = truncateQuestion(question.text);
    marker.setAttribute("aria-describedby", tooltip.id);
    marker.appendChild(tooltip);

    const activate = (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      document.querySelectorAll(`.${markerClass}.${activeClass}`).forEach((node) => {
        node.classList.remove(activeClass);
      });
      marker.classList.add(activeClass);
      scrollToQuestion(question.node);
      highlightQuestion(question.node);
    };

    marker.addEventListener("pointerup", activate, true);
    marker.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") activate(event);
    }, true);
    return marker;
  }

  function signatureFor(questions, scroller) {
    const scrollerHeight = scroller ? `${scroller.scrollHeight}:${scroller.clientHeight}` : "";
    return `${scrollerHeight}|${questions.map((question) => (
      `${question.nodeId}:${Math.round(question.markerTop * 10)}:${truncateQuestion(question.text)}`
    )).join("|")}`;
  }

  function refresh() {
    if (state.destroyed) return;
    installStyle();
    if (!state.enabled) {
      removeTimeline();
      return;
    }

    const questions = prepareQuestions(timelineQuestions());
    if (questions.length === 0) {
      removeTimeline();
      return;
    }

    const scroller = nearestScroller(questions[0].node);
    const signature = signatureFor(questions, scroller);
    const existing = document.querySelector(`.${timelineClass}`);
    if (existing?.dataset.signature === signature) {
      alignTimeline(existing, scroller);
      return;
    }

    removeTimeline();
    const container = document.createElement("div");
    container.className = timelineClass;
    container.dataset.version = VERSION;
    container.dataset.signature = signature;

    const track = document.createElement("div");
    track.className = trackClass;
    container.appendChild(track);
    questions.forEach((question) => container.appendChild(createMarker(question)));
    alignTimeline(container, scroller);
    document.body.appendChild(container);
    state.lastSignature = signature;
  }

  function relevantNode(node) {
    if (node?.nodeType !== 1 || isExtensionUiNode(node)) return false;
    const selector = [
      '[data-message-author-role]',
      '[data-testid="conversation-turn"]',
      '[class*="user-message"]',
      '[class*="UserMessage"]',
      ".thread-scroll-container",
      "main",
    ].join(", ");
    return !!node.matches?.(selector)
      || !!node.closest?.(selector)
      || !!node.querySelector?.(selector)
      || nodeOrAncestorLooksLikeCodexUserBubble(node);
  }

  function shouldSchedule(mutations) {
    if (!mutations) return true;
    return mutations.some((mutation) => {
      if (isExtensionUiNode(mutation.target)) return false;
      const changed = [
        mutation.target,
        ...Array.from(mutation.addedNodes),
        ...Array.from(mutation.removedNodes),
      ];
      return changed.some(relevantNode);
    });
  }

  function scheduleRefresh(mutations) {
    if (!shouldSchedule(mutations)) return;
    clearTimeout(state.scanTimer);
    state.scanTimer = setTimeout(refresh, 180);
  }

  function installObserver() {
    state.observer?.disconnect();
    state.observer = new MutationObserver(scheduleRefresh);
    state.observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  function onResize() {
    cancelAnimationFrame(state.resizeRaf);
    state.resizeRaf = requestAnimationFrame(refresh);
  }

  function start() {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", start, { once: true });
      return;
    }
    installStyle();
    installObserver();
    window.addEventListener("resize", onResize, { passive: true });
    refresh();
  }

  function setEnabled(enabled) {
    state.enabled = !!enabled;
    writeEnabled(state.enabled);
    refresh();
  }

  function destroy() {
    state.destroyed = true;
    clearTimeout(state.scanTimer);
    cancelAnimationFrame(state.resizeRaf);
    state.observer?.disconnect();
    window.removeEventListener("resize", onResize);
    removeTimeline();
    document.getElementById(styleId)?.remove();
  }

  window.CodexConversationTimeline = {
    version: VERSION,
    refresh,
    enable: () => setEnabled(true),
    disable: () => setEnabled(false),
    destroy,
    questions: () => timelineQuestions().map((question) => ({
      id: question.nodeId,
      text: question.text,
    })),
  };

  start();
})();
