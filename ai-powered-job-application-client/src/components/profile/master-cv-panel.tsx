"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MasterCvDto } from "@careerpilot/server/contracts";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";

type CvResponse = {
  data: { current: MasterCvDto | null; versions: MasterCvDto[] };
};

const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function MasterCvPanel() {
  const [versions, setVersions] = useState<MasterCvDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<CvResponse>("/api/v1/profile/master-cv");
      setVersions(result.data.versions);
    } catch (loadError) {
      setError((loadError as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/v1/profile/master-cv", {
        method: "POST",
        body,
      });
      const result = (await response.json()) as {
        data?: MasterCvDto;
        error?: { message?: string };
      };
      if (!response.ok || !result.data) {
        throw new Error(result.error?.message ?? "Upload failed.");
      }
      setNotice(`Master CV v${result.data.masterCvVersion} uploaded.`);
      await load();
    } catch (uploadError) {
      setError((uploadError as Error).message);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function remove(id: string) {
    setError(null);
    setNotice(null);
    if (!window.confirm("Delete this master CV version? This cannot be undone.")) {
      return;
    }
    try {
      await apiFetch(`/api/v1/profile/master-cv?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      setNotice("Version deleted.");
      await load();
    } catch (deleteError) {
      setError((deleteError as Error).message);
    }
  }

  const current = versions.find((item) => item.isCurrent) ?? null;

  return (
    <Card>
      <CardTitle>Master CV</CardTitle>
      <CardDescription className="mt-sm">
        PDF or DOCX only. File signatures and size are verified on the server;
        every version is retained.
      </CardDescription>

      <div className="mt-lg flex flex-col gap-md">
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          aria-label="Master CV file"
          onChange={upload}
          disabled={uploading}
          className="font-body text-body-sm"
        />
        <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {uploading ? "Uploading…" : "Choose a file to upload a new version."}
        </p>
      </div>

      {error ? <p role="alert" className="mt-md font-body text-body-sm text-light-error dark:text-dark-error">{error}</p> : null}
      {notice ? <p role="status" className="mt-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{notice}</p> : null}

      {loading ? (
        <p className="mt-lg font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Loading CV versions…</p>
      ) : versions.length === 0 ? (
        <p className="mt-lg font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          No master CV uploaded yet.
        </p>
      ) : (
        <ul className="mt-lg flex flex-col gap-md">
          {versions.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-md rounded-md border border-light-outline-variant p-md dark:border-dark-outline-variant"
            >
              <div>
                <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  v{item.masterCvVersion} · {item.originalName}
                  {item.isCurrent ? " · current" : ""}
                </p>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {item.format.toUpperCase()} · {formatBytes(item.sizeBytes)} · uploaded{" "}
                  {new Date(item.createdAt).toLocaleDateString()} · sha256 {item.sha256.slice(0, 12)}…
                </p>
              </div>
              <div className="flex flex-wrap gap-sm">
                {item.format === "pdf" ? (
                  <a
                    href={`/api/v1/profile/master-cv/${item.id}/content?mode=inline`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md border border-light-outline-variant px-md py-sm font-label text-label-sm text-light-on-surface hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container-low"
                  >
                    Preview
                  </a>
                ) : null}
                <a
                  href={`/api/v1/profile/master-cv/${item.id}/content`}
                  className="rounded-md border border-light-outline-variant px-md py-sm font-label text-label-sm text-light-on-surface hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container-low"
                >
                  Download
                </a>
                {!item.isSnapshot ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => void remove(item.id)}>
                    Delete
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {current ? (
        <p className="mt-lg font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Uploading a new file replaces the current version; older versions remain available above.
        </p>
      ) : null}
    </Card>
  );
}
