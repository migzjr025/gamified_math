"use client";

import React from "react";
import { GradeRow } from "./types";
import ConfirmDialog from "../ui/ConfirmDialog";

interface DeleteConfirmDialogProps {
  target: GradeRow | null;
  onClose: () => void;
  onConfirm: (id: number) => void;
}

export default function DeleteConfirmDialog({
  target,
  onClose,
  onConfirm,
}: DeleteConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={Boolean(target)}
      title="Delete Grade Record?"
      description={
        <>
          Are you sure you want to remove the grade for{" "}
          <strong className="text-white">{target?.assessmentTitle || "this assessment"}</strong>? This action cannot be undone.
        </>
      }
      confirmLabel="Delete Grade"
      onClose={onClose}
      onConfirm={() => target && onConfirm(target.id)}
    />
  );
}
