"use client";

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="max-w-lg mx-auto my-12">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-red-500">
            <AlertTriangle className="w-4 h-4" />
            Something went wrong
          </CardTitle>
          <CardDescription>
            An unexpected error occurred while rendering this view.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs font-mono bg-muted p-3 rounded-md text-muted-foreground break-all">
            {error.message || "Unknown runtime error"}
          </p>
          <Button variant="brand" onClick={reset}>
            <RotateCcw className="w-3.5 h-3.5" />
            Try Again
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
