import Icon from "@/components/v2/ui/Icon";

/** Errore di caricamento con "Riprova". */
export default function ErrorState({
  message = "Non riesco a caricare i dati.",
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-4 py-6 text-center">
      <span className="text-[color:var(--hmr-danger)]">
        <Icon name="alert" size={28} />
      </span>
      <p className="text-sm">{message}</p>
      {onRetry ? (
        <button type="button" className="ui-btn mt-1 min-h-[44px]" onClick={onRetry}>
          Riprova
        </button>
      ) : null}
    </div>
  );
}
