"use client";

import React, { useEffect } from "react";
import { OpenWorkStatusScreen } from "@/components/OpenWorkStatusScreen";
import { isChunkLoadError, purgeCachesAndReload, recoverFromChunkError } from "@/lib/chunkRecovery";

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkErr = isChunkLoadError(error);

  useEffect(() => {
    if (chunkErr) {
      recoverFromChunkError();
    }
  }, [chunkErr]);

  return (
    <html lang="en" className="dark">
      <body className="bg-[#09090b] text-zinc-100 antialiased">
        <OpenWorkStatusScreen
          mode={chunkErr ? "redirecting" : "error"}
          title={chunkErr ? "Refreshing Updated OpenWork Assets" : "Application Recovery Needed"}
          description={
            chunkErr
              ? "A newer OpenWork build is available. Reloading updated workspace chunks cleanly..."
              : error?.message
                ? `A critical interface error occurred: ${error.message}`
                : "A critical interface error occurred. Reload or retry to recover your OpenWork session."
          }
          actionLabel="Reload Application"
          onAction={() => (chunkErr ? void purgeCachesAndReload() : reset())}
          secondaryLabel="Return Home"
          onSecondaryAction={() => window.location.assign("/")}
        />
      </body>
    </html>
  );
}
