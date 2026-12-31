"use client";

import { useEffect, useRef, useState } from "react";
import { pick, type Picked } from "@/lib/files";

/**
 * Files dropped anywhere on the page.
 *
 * Without a listener on the whole window, a file that misses the drop zone by a pixel makes the
 * browser open it in place of the page, and everything typed is gone.
 */
export function usePageDrop(onFiles: (files: Picked[]) => void): boolean {
  const [over, setOver] = useState(false);
  const handler = useRef(onFiles);
  useEffect(() => {
    handler.current = onFiles;
  });

  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true;
    let leaving: ReturnType<typeof setTimeout> | undefined;

    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      clearTimeout(leaving);
      setOver(true);
    };
    // `dragleave` fires for every element the pointer crosses. `dragover` keeps firing while the
    // pointer is anywhere on the page, so leaving is simply its absence.
    const onLeave = () => {
      clearTimeout(leaving);
      leaving = setTimeout(() => setOver(false), 120);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e) || !e.dataTransfer) return;
      e.preventDefault();
      clearTimeout(leaving);
      setOver(false);
      void pick(e.dataTransfer).then((files) => handler.current(files));
    };

    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      clearTimeout(leaving);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return over;
}
