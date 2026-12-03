"use client";

import NextError from "next/error";

// Fallback for requests the proxy does not route to a locale (e.g. /missing.txt).
export default function GlobalNotFound() {
  return (
    <html lang="en">
      <body>
        <NextError statusCode={404} />
      </body>
    </html>
  );
}
