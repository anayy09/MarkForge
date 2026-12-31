"use client";

import { ArrowUpRight } from "@phosphor-icons/react";
import { Button } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { reportBody, reportUrl, type ReportInput } from "@/lib/report";

/**
 * Shows the whole report before anything opens.
 *
 * An issue on GitHub is public, and someone converting a private document has every reason to
 * wonder what goes into it. The text here is the text sent, not a description of it.
 */
export function ReportDialog({ input, onClose }: { input: ReportInput; onClose: () => void }) {
  return (
    <Dialog title="Report a problem" onClose={onClose}>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
        This opens a new issue on GitHub with the text below already filled in. You can change it
        there, and nothing is sent until you submit it. You need a GitHub account.
      </p>
      <p className="mt-2 text-[13px] leading-relaxed text-ink">
        Your document and its name are not included. The issue will be public.
      </p>
      <pre className="mt-4 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-panel bg-sunken p-3 font-mono text-[11px] leading-relaxed text-ink-muted">
        {reportBody(input)}
      </pre>
      <div className="mt-6 flex items-center gap-2">
        <Button
          variant="primary"
          onClick={() => {
            window.open(reportUrl(input), "_blank", "noopener,noreferrer");
            onClose();
          }}
        >
          Open GitHub
          <ArrowUpRight size={13} />
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
  );
}
