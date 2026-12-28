/**
 * Contenitore dell'app da campo (ex v1) dentro la v2. `transform` fa sì che i suoi elementi `fixed`
 * si ancorino a questo riquadro e non allo schermo: non finiscono sotto la barra di navigazione.
 */
export default function V2TrackFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden [--hmr-app-h:100%] [transform:translateZ(0)] max-lg:[--safe-bottom:0px]">
      {children}
    </div>
  );
}
