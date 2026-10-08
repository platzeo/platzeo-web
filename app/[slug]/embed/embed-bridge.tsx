"use client";

import { useEffect, useRef, useCallback } from "react";

interface EmbedBridgeProps {
  widgetId: string;
}

/**
 * Client component that communicates with the parent window via postMessage.
 * Sends resize events, booking-confirmed, and step-changed messages.
 */
export function EmbedBridge({ widgetId }: EmbedBridgeProps) {
  const lastHeightRef = useRef<number>(0);

  const sendMessage = useCallback(
    (type: string, extra?: Record<string, unknown>) => {
      if (typeof window === "undefined" || !window.parent) return;
      window.parent.postMessage(
        { type, id: widgetId, ...extra },
        "*"
      );
    },
    [widgetId]
  );

  // Observe document height changes and send resize events
  useEffect(() => {
    function reportHeight() {
      // The height of the content, not of the document: the document is
      // never shorter than the frame, so a frame that had grown for a long
      // step kept that height (and its empty space) for good.
      const content = document.querySelector<HTMLElement>(".platzeo-booking-embed");
      const height = Math.ceil(content?.getBoundingClientRect().height ?? document.documentElement.scrollHeight);
      if (height !== lastHeightRef.current) {
        lastHeightRef.current = height;
        sendMessage("platzeo:resize", { height });
      }
    }

    // Initial report
    reportHeight();

    const observer = new ResizeObserver(() => {
      reportHeight();
    });

    observer.observe(document.body);

    // Also observe mutations for dynamic content changes
    const mutationObserver = new MutationObserver(() => {
      requestAnimationFrame(reportHeight);
    });

    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
    });

    return () => {
      observer.disconnect();
      mutationObserver.disconnect();
    };
  }, [sendMessage]);

  // Listen for custom events dispatched by the booking form
  useEffect(() => {
    function handleBookingConfirmed() {
      sendMessage("platzeo:booking-confirmed");
    }

    function handleStepChanged(e: Event) {
      const detail = (e as CustomEvent).detail;
      sendMessage("platzeo:step-changed", { step: detail?.step });
    }

    window.addEventListener("platzeo:booking-confirmed", handleBookingConfirmed);
    window.addEventListener("platzeo:step-changed", handleStepChanged);
    // The form announces its first step before this listener exists.
    sendMessage("platzeo:step-changed", { step: "datetime" });

    return () => {
      window.removeEventListener("platzeo:booking-confirmed", handleBookingConfirmed);
      window.removeEventListener("platzeo:step-changed", handleStepChanged);
    };
  }, [sendMessage]);

  return null;
}
