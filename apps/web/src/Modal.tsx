import { type ReactNode, useEffect, useRef } from "react";
import { useT } from "./i18n.ts";
import { CloseIcon } from "./icons.tsx";

type Props = { title: string; icon: ReactNode; onClose: () => void; children: ReactNode };

export function Modal({ title, icon, onClose, children }: Props) {
  const { t } = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    dialog.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal panel"
      tabIndex={-1}
      aria-labelledby="modal-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <div className="modal-body">
        <header>
          <span className="modal-icon">{icon}</span>
          <h2 id="modal-title">{title}</h2>
          <button type="button" className="square" onClick={onClose} aria-label={t("close")}><CloseIcon /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
