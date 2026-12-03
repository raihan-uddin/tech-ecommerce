"use client";

import NextError from "next/error";

// Last-resort boundary when the locale layout itself fails; it replaces the whole document.
export default function GlobalError() {
  return (
    <html lang="en">
      <body>
        <NextError statusCode={500} />
      </body>
    </html>
  );
}
