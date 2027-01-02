"use client";

import { useId, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx.ts";
import { IconX } from "./icons/generated.tsx";
import { useDialog } from "./useDialog.ts";

interface DialogBaseProps {
  open: boolean;
  onClose: () => void;
  /** Visible title; also the dialog's accessible name. */
  title: ReactNode;
  /** Accessible name of the close button ("Close" / "বন্ধ করুন"). Required: no English defaults. */
  closeLabel: string;
  children: ReactNode;
  /** Footer actions (buttons). */
  footer?: ReactNode;
  /** Element to focus when opening; defaults to the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Close when the backdrop is clicked (default true). */
  dismissOnBackdrop?: boolean;
  /**
   * Modal only: its own header instead of the title row with the close button. It must render
   * the title with the given id (the dialog's accessible name) and a way to close.
   */
  header?: (titleId: string) => ReactNode;
  /**
   * Modal only: `lg` is the form dialog (S-03 235:10553): 560 wide, radius 20 and a 22 px extra
   * bold title.
   */
  size?: "md" | "lg";
  /**
   * Modal only: below md the dialog fills the screen (inside the safe area) with no padding
   * around its content, which is centred under the header. For the photo viewer. md and up: the
   * same card, but its content may shrink to the card's height (give it `min-h-0`) instead of
   * the card scrolling.
   */
  fullscreen?: boolean;
  className?: string;
}

const never = () => () => {};
/**
 * False on the server and while its page hydrates, so a dialog that is open from the start renders
 * nothing there, as the server did, and opens right after. True at once for any later render.
 */
const useInBrowser = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

const closeBtn =
  "inline-flex size-11 md:size-9 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-surface-page hover:text-fg-primary " +
  "focus-visible:outline-2 focus-visible:outline-focus-ring";

function Header({
  titleId,
  title,
  closeLabel,
  onClose,
  large = false,
  drawer = false,
  className,
}: {
  titleId: string;
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  /** The form dialog's 22 px extra bold title (S-03 235:10553). */
  large?: boolean;
  /** The drawer's header (F-15 252:45155): 24 px title and a 28 px close box with a 44 px hit area. */
  drawer?: boolean;
  className?: string | undefined;
}) {
  return (
    <div
      className={cx(
        "flex justify-between gap-4 large-text:flex-nowrap!",
        large || drawer ? "items-center" : "items-start",
        className,
      )}
    >
      <h2
        id={titleId}
        className={cx(
          "text-fg-primary",
          large ? "text-hero-sm leading-7.75" : drawer ? "text-h2" : "text-h3",
        )}
      >
        {title}
      </h2>
      <button
        type="button"
        className={
          drawer
            ? "tap-target inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-surface-page hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
            : closeBtn
        }
        aria-label={closeLabel}
        onClick={onClose}
      >
        <IconX size={drawer ? 22 : 20} />
      </button>
    </div>
  );
}

/**
 * Modal (Figma 47:19590): centred card from md up, bottom sheet on phones.
 * Rendered in a portal on <body>; the rest of the page is inert while open.
 * Focus trap, Esc closes (top dialog only), focus returns to the opener,
 * page scroll locked. Renders nothing when closed. Client component.
 */
export function Modal({
  open,
  onClose,
  title,
  closeLabel,
  children,
  footer,
  initialFocus,
  dismissOnBackdrop = true,
  header,
  size = "md",
  fullscreen = false,
  className,
}: Omit<DialogBaseProps, "children"> & {
  /**
   * A function receives the title's id, for a dialog whose visible title sits in its content
   * (the Quick view, F-11): render it there as the element with that id, and pass `header`.
   */
  children: ReactNode | ((titleId: string) => ReactNode);
}) {
  const panel = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const shown = useInBrowser() && open;
  useDialog(shown, onClose, panel, root, initialFocus);
  if (!shown) return null;
  return createPortal(
    <div
      ref={root}
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
    >
      <div
        aria-hidden
        className="absolute inset-0 bg-overlay"
        onClick={dismissOnBackdrop ? onClose : undefined}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "relative flex w-full flex-col gap-4 overflow-y-auto bg-surface-card p-5 shadow-overlay outline-none md:p-7",
          fullscreen
            ? "max-md:h-full max-md:p-0 max-md:pt-[env(safe-area-inset-top)] max-md:pr-[env(safe-area-inset-right)] max-md:pb-[env(safe-area-inset-bottom)] max-md:pl-[env(safe-area-inset-left)] md:max-h-9/10"
            : "max-h-9/10 rounded-t-modal",
          size === "lg" ? "md:max-w-140 md:rounded-3xl" : "md:max-w-120 md:rounded-modal",
          className,
        )}
      >
        {header ? (
          header(titleId)
        ) : (
          <Header
            titleId={titleId}
            title={title}
            closeLabel={closeLabel}
            onClose={onClose}
            large={size === "lg"}
            className={
              fullscreen ? "max-md:items-center max-md:py-2 max-md:pr-2 max-md:pl-4" : undefined
            }
          />
        )}
        <div
          className={cx(
            "text-body text-fg-secondary",
            fullscreen && "max-md:my-auto md:flex md:min-h-0 md:flex-col",
          )}
        >
          {typeof children === "function" ? children(titleId) : children}
        </div>
        {footer ? <div className="flex flex-wrap justify-end gap-2.5">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export interface DrawerProps extends DialogBaseProps {
  /** Edge it slides from: right for the cart, left for the mobile menu. */
  side?: "left" | "right";
  /** Optional full-width strip rendered directly below the header and above the scrollable body. */
  banner?: ReactNode;
}

/** Side drawer for the cart and the mobile menu. Same behaviour as Modal. Client component. */
export function Drawer({
  open,
  onClose,
  title,
  closeLabel,
  banner,
  children,
  footer,
  initialFocus,
  dismissOnBackdrop = true,
  side = "right",
  className,
}: DrawerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const shown = useInBrowser() && open;
  useDialog(shown, onClose, panel, root, initialFocus);
  if (!shown) return null;
  return createPortal(
    <div ref={root} className="fixed inset-0 z-50">
      <div
        aria-hidden
        className="absolute inset-0 bg-overlay"
        onClick={dismissOnBackdrop ? onClose : undefined}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "absolute top-0 bottom-0 flex w-full max-w-110 flex-col bg-surface-card shadow-overlay outline-none",
          // Large text: header and footer would fill a short screen, so everything scrolls.
          "large-text-any:overflow-y-auto",
          side === "right" ? "right-0" : "left-0",
          className,
        )}
      >
        <div className="flex h-18 shrink-0 flex-col justify-center border-b border-line-default px-6 large-text:h-auto large-text:min-h-18">
          <Header
            titleId={titleId}
            title={title}
            closeLabel={closeLabel}
            onClose={onClose}
            drawer
          />
        </div>
        {banner}
        <div className="flex-1 overflow-y-auto p-6 large-text-any:shrink-0 large-text-any:basis-auto large-text-any:overflow-visible">
          {children}
        </div>
        {footer ? <div className="border-t border-line-default p-6">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
