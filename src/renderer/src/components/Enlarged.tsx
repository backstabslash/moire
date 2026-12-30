import { useEffect, useRef } from "react";

export const mediaUrl = (root: string, file: string, version: number) =>
  `moire://media/?root=${encodeURIComponent(root)}&file=${encodeURIComponent(file)}&v=${version}`;

export function Enlarged({ src, label, onClose }: { src: string; label: string; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="shot-view" aria-label={label} onClose={onClose} onClick={onClose} onKeyDown={(e) => e.stopPropagation()}>
      <img className="is-fit" src={src} alt={label} />
    </dialog>
  );
}
