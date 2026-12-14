"use client";

import React from "react";
import { OpenWorkStatusScreen } from "@/components/OpenWorkStatusScreen";

export default function NotFoundPage() {
  return (
    <OpenWorkStatusScreen
      mode="not_found"
      title="Route Not Found"
      description="This OpenWork URL does not exist or may have moved."
      actionLabel="Return to Workspace"
      onAction={() => window.location.assign("/")}
      secondaryLabel="Go Back"
      onSecondaryAction={() => window.history.back()}
      redirectHref="/"
      redirectSeconds={5}
    />
  );
}
