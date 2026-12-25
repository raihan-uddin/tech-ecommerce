// Scheduled events of an article or a page on its edit screen (issue 580): Payload's drawer lists
// only the coming ones, so a failed or overdue one would go unseen.
import "./schedule-status.css";
import type { UIFieldServerProps } from "payload";
import { scheduleNotes } from "../scheduled-jobs.ts";

export async function ScheduleStatus({ collectionSlug, i18n, id, payload }: UIFieldServerProps) {
  if (!id || (collectionSlug !== "posts" && collectionSlug !== "pages")) return null;
  const notes = await scheduleNotes(payload, collectionSlug, id, i18n.language);
  if (!notes.length) return null;
  return (
    <ul className="field-type tn-cms-schedule" role="status">
      {notes.map((note) => (
        <li key={note.text} data-state={note.state}>
          {note.text}
        </li>
      ))}
    </ul>
  );
}
