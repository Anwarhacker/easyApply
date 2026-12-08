import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

type Placement = "top" | "bottom" | "left" | "right";
type InfoButtonProps = {
  content: string;
  label: string;
  placement?: Placement;
  size?: "tiny" | "small";
  heading?: string;
};
type Position = { top: number; left: number; placement: Placement };
const EDGE = 10;
const GAP = 7;
let activePopover: { owner: object; close: () => void } | null = null;

export function InfoButton({ content, label, placement = "bottom", size = "tiny", heading }: InfoButtonProps) {
  const id = useId();
  const owner = useRef<object>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);

  useEffect(() => () => { if (activePopover?.owner === owner.current) activePopover = null; }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !popover.current?.contains(target)) setOpen(false);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keydown, true);
    return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", keydown, true); };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !trigger.current || !popover.current) return;
    if (!popover.current.matches(":popover-open")) popover.current.showPopover();
    const anchor = trigger.current.getBoundingClientRect();
    const tip = popover.current.getBoundingClientRect();
    const available = {
      top: anchor.top - EDGE - GAP,
      bottom: window.innerHeight - anchor.bottom - EDGE - GAP,
      left: anchor.left - EDGE - GAP,
      right: window.innerWidth - anchor.right - EDGE - GAP,
    };
    let side = placement;
    if (side === "top" && available.top < tip.height) side = available.bottom >= tip.height ? "bottom" : "bottom";
    else if (side === "bottom" && available.bottom < tip.height && available.top > available.bottom) side = "top";
    else if (side === "left" && available.left < tip.width && available.right > available.left) side = "right";
    else if (side === "right" && available.right < tip.width && available.left > available.right) side = "left";

    let top = anchor.bottom + GAP;
    let left = anchor.left + anchor.width / 2 - tip.width / 2;
    if (side === "top") top = anchor.top - tip.height - GAP;
    if (side === "left") { top = anchor.top + anchor.height / 2 - tip.height / 2; left = anchor.left - tip.width - GAP; }
    if (side === "right") { top = anchor.top + anchor.height / 2 - tip.height / 2; left = anchor.right + GAP; }
    if (side === "bottom") top = anchor.bottom + GAP;
    top = Math.max(EDGE, Math.min(top, window.innerHeight - tip.height - EDGE));
    left = Math.max(EDGE, Math.min(left, window.innerWidth - tip.width - EDGE));
    setPosition({ top, left, placement: side });
  }, [open, placement, content, heading, layoutVersion]);

  useEffect(() => {
    if (!open) return;
    const reposition = () => setLayoutVersion(version => version + 1);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => { window.removeEventListener("resize", reposition); window.removeEventListener("scroll", reposition, true); };
  }, [open]);

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (open) { setOpen(false); if (activePopover?.owner === owner.current) activePopover = null; return; }
    activePopover?.close();
    activePopover = { owner: owner.current, close: () => setOpen(false) };
    setPosition(null);
    setOpen(true);
  }

  return <>
    <button
      ref={trigger}
      type="button"
      className={`info-button info-button-${size}`}
      aria-label={`Help: ${label}`}
      aria-expanded={open}
      aria-describedby={open ? id : undefined}
      onPointerDown={event => event.stopPropagation()}
      onClick={toggle}
    ><span aria-hidden="true">ⓘ</span></button>
    {open && createPortal(<div ref={popover} id={id} role="tooltip" popover="manual" className={`info-popover info-popover-${position?.placement ?? placement}`} style={position ? { top: position.top, left: position.left } : { visibility: "hidden", top: 0, left: 0 }}>
      {heading && <strong>{heading}</strong>}{content}
    </div>, document.body)}
  </>;
}
