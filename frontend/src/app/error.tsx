"use client";

import React, { useEffect } from "react";
import { OpenWorkStatusScreen } from "@/components/OpenWorkStatusScreen";
import { isChunkLoadError, purgeCachesAndReload, recoverFromChunkError } from "@/lib/chunkRecovery";

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkErr = isChunkLoadError(error);

  useEffect(() => {
    console.error("OpenWork route error:", error);
    if (chunkErr) {
      recoverFromChunkError();
    }
  }, [error, chunkErr]);

  if (chunkErr) {
    return (
      <OpenWorkStatusScreen
        mode="redirecting"
        title="Refreshing Updated OpenWork Assets"
        description="A newer OpenWork build was deployed while this tab was open. Reloading latest modules cleanly..."
        actionLabel="Reload OpenWork"
        onAction={() => void purgeCachesAndReload()}
        secondaryLabel="Return Home"
        onSecondaryAction={() => window.location.assign("/")}
      />
    );
  }

  return (
    <OpenWorkStatusScreen
      mode="error"
      title="Something Interrupted This View"
      description={
        error?.message
          ? `OpenWork encountered an unexpected issue: ${error.message}`
          : "OpenWork encountered an unexpected rendering error. You can retry without losing your workspace."
      }
      actionLabel="Retry View"
      onAction={reset}
      secondaryLabel="Return Home"
      onSecondaryAction={() => window.location.assign("/")}
    />
  );
}
