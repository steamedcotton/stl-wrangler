import { useEffect, useRef, type ReactNode } from 'react';

/** A native <dialog> shown modally: Escape cancels, focus is trapped. */
export function Modal({
  title,
  onCancel,
  children,
  className,
}: {
  title: string;
  onCancel: () => void;
  children: ReactNode;
  /** Extra class, e.g. for a wider dialog. */
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className ? `modal ${className}` : 'modal'}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
