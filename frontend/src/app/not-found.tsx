import React from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="max-w-md mx-auto my-14">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Page not found</CardTitle>
          <CardDescription>
            The requested game or analytics page could not be located.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Button variant="brand" asChild>
            <Link href="/">Back to Overview</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/games">Browse Games</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
