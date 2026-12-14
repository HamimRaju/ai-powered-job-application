"use client";

import { useCallback, useEffect, useState } from "react";
import {
  profileInputSchema,
  type ProfileDto,
  type ProfileInput,
} from "@careerpilot/server/contracts";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/api";
import MasterCvPanel from "./master-cv-panel";

const emptyProfile: ProfileInput = {
  personal: {
    fullName: "",
    headline: null,
    email: null,
    phone: null,
    location: null,
    links: { linkedin: null, github: null, portfolio: null },
  },
  summary: null,
  skills: [],
  experience: [],
  education: [],
  projects: [],
  certifications: [],
  achievements: [],
};

function patchItem<T>(
  list: T[],
  index: number,
  patch: Partial<T>,
): T[] {
  return list.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `entry-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const commaList = (items: string[]) => items.join(", ");
const splitList = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const lines = (value: string | null | undefined) =>
  value
    ? value
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
const asLines = (items: string[]) => items.join("\n");

type SaveState = "idle" | "saving" | "saved" | "error";

export default function ProfileManager() {
  const [profile, setProfile] = useState<ProfileDto | null>(null);
  const [form, setForm] = useState<ProfileInput>(emptyProfile);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await apiFetch<{ data: ProfileDto }>("/api/v1/profile");
      setProfile(result.data);
      setForm(result.data);
      setIsCreating(false);
    } catch (error) {
      const message = (error as Error).message;
      if (message.toLowerCase().includes("no profile")) {
        setProfile(null);
        setForm(emptyProfile);
      } else {
        setLoadError(message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and load() sets the loading state.
    queueMicrotask(() => void load());
  }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaveError(null);
    const parsed = profileInputSchema.safeParse(form);
    if (!parsed.success) {
      setSaveState("error");
      setSaveError(
        `Please check: ${parsed.error.issues
          .map((issue) => issue.path.join(".") || "body")
          .slice(0, 5)
          .join(", ")}`,
      );
      return;
    }
    setSaveState("saving");
    try {
      const result = await apiFetch<{ data: ProfileDto }>("/api/v1/profile", {
        method: "PUT",
        body: JSON.stringify(parsed.data),
      });
      setProfile(result.data);
      setForm(result.data);
      setIsCreating(false);
      setSaveState("saved");
    } catch (error) {
      setSaveState("error");
      setSaveError((error as Error).message);
    }
  }

  const setPersonal = (patch: Partial<ProfileInput["personal"]>) =>
    setForm((current) => ({
      ...current,
      personal: { ...current.personal, ...patch },
    }));
  const setLinks = (patch: Partial<NonNullable<ProfileInput["personal"]["links"]>>) =>
    setPersonal({
      links: { ...form.personal.links, ...patch },
    });

  if (loading) {
    return (
      <Card aria-busy="true">
        <CardTitle>Loading profile…</CardTitle>
        <CardDescription className="mt-sm">Fetching your saved information.</CardDescription>
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card role="alert">
        <CardTitle>Could not load your profile</CardTitle>
        <CardDescription className="mt-sm">{loadError}</CardDescription>
        <Button className="mt-lg" variant="outline" onClick={() => void load()}>
          Try again
        </Button>
      </Card>
    );
  }

  if (!profile && !isCreating) {
    return (
      <Card>
        <CardTitle>No profile yet</CardTitle>
        <CardDescription className="mt-sm">
          Add your professional information once. It becomes the verified source
          for every later job application.
        </CardDescription>
        <Button className="mt-lg" onClick={() => setIsCreating(true)}>
          Create profile
        </Button>
      </Card>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-xl">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-lg">
          <div>
            <CardTitle>{profile ? "Professional profile" : "New profile"}</CardTitle>
            <CardDescription className="mt-sm">
              Only verified information you enter is shown. Nothing is generated.
            </CardDescription>
          </div>
          {profile ? (
            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Updated {new Date(profile.updatedAt).toLocaleString()}
            </span>
          ) : null}
        </div>

        <section className="mt-xl grid gap-lg sm:grid-cols-2" aria-label="Personal information">
          <div className="flex flex-col gap-sm">
            <Label htmlFor="fullName">Full name</Label>
            <Input
              id="fullName"
              value={form.personal.fullName}
              onChange={(event) => setPersonal({ fullName: event.target.value })}
              required
              maxLength={120}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="headline">Professional headline</Label>
            <Input
              id="headline"
              value={form.personal.headline ?? ""}
              onChange={(event) => setPersonal({ headline: event.target.value || null })}
              maxLength={200}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={form.personal.email ?? ""}
              onChange={(event) => setPersonal({ email: event.target.value || null })}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="phone">Phone</Label>
            <Input
              id="phone"
              value={form.personal.phone ?? ""}
              onChange={(event) => setPersonal({ phone: event.target.value || null })}
              maxLength={40}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="location">Location</Label>
            <Input
              id="location"
              value={form.personal.location ?? ""}
              onChange={(event) => setPersonal({ location: event.target.value || null })}
              maxLength={200}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="linkedin">LinkedIn URL</Label>
            <Input
              id="linkedin"
              type="url"
              value={form.personal.links?.linkedin ?? ""}
              onChange={(event) => setLinks({ linkedin: event.target.value || null })}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="github">GitHub URL</Label>
            <Input
              id="github"
              type="url"
              value={form.personal.links?.github ?? ""}
              onChange={(event) => setLinks({ github: event.target.value || null })}
            />
          </div>
          <div className="flex flex-col gap-sm">
            <Label htmlFor="portfolio">Portfolio URL</Label>
            <Input
              id="portfolio"
              type="url"
              value={form.personal.links?.portfolio ?? ""}
              onChange={(event) => setLinks({ portfolio: event.target.value || null })}
            />
          </div>
        </section>

        <section className="mt-xl flex flex-col gap-sm" aria-label="Summary">
          <Label htmlFor="summary">Professional summary</Label>
          <Textarea
            id="summary"
            rows={4}
            maxLength={5000}
            value={form.summary ?? ""}
            onChange={(event) => setForm((current) => ({ ...current, summary: event.target.value || null }))}
          />
        </section>
      </Card>

      <Card>
        <CardTitle>Skills</CardTitle>
        <CardDescription className="mt-sm">Group skills by category.</CardDescription>
        <div className="mt-lg flex flex-col gap-lg">
          {form.skills.map((group, index) => (
            <div key={group.category ?? index} className="grid gap-md sm:grid-cols-[1fr_2fr_auto]">
              <Input
                aria-label={`Skill category ${index + 1}`}
                placeholder="Category"
                value={group.category ?? ""}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    skills: patchItem(current.skills, index, {
                      category: event.target.value || null,
                    }),
                  }))
                }
              />
              <Input
                aria-label={`Skills ${index + 1}`}
                placeholder="Comma-separated skills"
                value={commaList(group.items)}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    skills: patchItem(current.skills, index, {
                      items: splitList(event.target.value),
                    }),
                  }))
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    skills: current.skills.filter((_, i) => i !== index),
                  }))
                }
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              setForm((current) => ({
                ...current,
                skills: [...current.skills, { category: null, items: [] }],
              }))
            }
          >
            Add skill group
          </Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Work experience</CardTitle>
        <div className="mt-lg flex flex-col gap-lg">
          {form.experience.map((item, index) => (
            <div key={item.id} className="grid gap-md rounded-md border border-light-outline-variant p-lg dark:border-dark-outline-variant sm:grid-cols-2">
              <Input aria-label="Role" placeholder="Role" value={item.title} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { title: e.target.value }) }))} />
              <Input aria-label="Company" placeholder="Company" value={item.company} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { company: e.target.value }) }))} />
              <Input aria-label="Location" placeholder="Location" value={item.location ?? ""} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { location: e.target.value || null }) }))} />
              <Input aria-label="Start" placeholder="YYYY-MM" value={item.start ?? ""} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { start: e.target.value || null }) }))} />
              <Input aria-label="End" placeholder="YYYY-MM" disabled={item.current} value={item.end ?? ""} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { end: e.target.value || null }) }))} />
              <label className="flex items-center gap-sm font-body text-body-sm">
                <input type="checkbox" checked={item.current} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { current: e.target.checked, end: e.target.checked ? null : item.end }) }))} />
                Current role
              </label>
              <Textarea aria-label="Description" className="sm:col-span-2" rows={2} placeholder="Description" value={item.description ?? ""} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { description: e.target.value || null }) }))} />
              <Textarea aria-label="Bullets" className="sm:col-span-2" rows={3} placeholder="One achievement per line" value={asLines(item.bullets)} onChange={(e) => setForm((c) => ({ ...c, experience: patchItem(c.experience, index, { bullets: lines(e.target.value) }) }))} />
              <Button type="button" variant="ghost" size="sm" className="sm:col-span-2 self-start" onClick={() => setForm((c) => ({ ...c, experience: c.experience.filter((_, i) => i !== index) }))}>Remove</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setForm((c) => ({ ...c, experience: [...c.experience, { id: newId(), title: "", company: "", location: null, start: null, end: null, current: false, description: null, bullets: [] }] }))}>Add experience</Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Education</CardTitle>
        <div className="mt-lg flex flex-col gap-lg">
          {form.education.map((item, index) => (
            <div key={item.id} className="grid gap-md rounded-md border border-light-outline-variant p-lg dark:border-dark-outline-variant sm:grid-cols-2">
              <Input aria-label="Institution" placeholder="Institution" value={item.institution} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { institution: e.target.value }) }))} />
              <Input aria-label="Degree" placeholder="Degree" value={item.degree} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { degree: e.target.value }) }))} />
              <Input aria-label="Field of study" placeholder="Field of study" value={item.fieldOfStudy ?? ""} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { fieldOfStudy: e.target.value || null }) }))} />
              <Input aria-label="Start" placeholder="YYYY" value={item.start ?? ""} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { start: e.target.value || null }) }))} />
              <Input aria-label="End" placeholder="YYYY" disabled={item.current} value={item.end ?? ""} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { end: e.target.value || null }) }))} />
              <label className="flex items-center gap-sm font-body text-body-sm">
                <input type="checkbox" checked={item.current} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { current: e.target.checked, end: e.target.checked ? null : item.end }) }))} />
                Current
              </label>
              <Input aria-label="Details" className="sm:col-span-2" placeholder="Details" value={item.details ?? ""} onChange={(e) => setForm((c) => ({ ...c, education: patchItem(c.education, index, { details: e.target.value || null }) }))} />
              <Button type="button" variant="ghost" size="sm" className="sm:col-span-2 self-start" onClick={() => setForm((c) => ({ ...c, education: c.education.filter((_, i) => i !== index) }))}>Remove</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setForm((c) => ({ ...c, education: [...c.education, { id: newId(), institution: "", degree: "", fieldOfStudy: null, start: null, end: null, current: false, details: null }] }))}>Add education</Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Projects</CardTitle>
        <div className="mt-lg flex flex-col gap-lg">
          {form.projects.map((item, index) => (
            <div key={item.id} className="grid gap-md rounded-md border border-light-outline-variant p-lg dark:border-dark-outline-variant sm:grid-cols-2">
              <Input aria-label="Project name" placeholder="Name" value={item.name} onChange={(e) => setForm((c) => ({ ...c, projects: patchItem(c.projects, index, { name: e.target.value }) }))} />
              <Input aria-label="Project URL" placeholder="https://" value={item.url ?? ""} onChange={(e) => setForm((c) => ({ ...c, projects: patchItem(c.projects, index, { url: e.target.value || null }) }))} />
              <Input aria-label="Technologies" className="sm:col-span-2" placeholder="Comma-separated technologies" value={commaList(item.tech)} onChange={(e) => setForm((c) => ({ ...c, projects: patchItem(c.projects, index, { tech: splitList(e.target.value) }) }))} />
              <Textarea aria-label="Project description" className="sm:col-span-2" rows={2} value={item.description ?? ""} onChange={(e) => setForm((c) => ({ ...c, projects: patchItem(c.projects, index, { description: e.target.value || null }) }))} />
              <Button type="button" variant="ghost" size="sm" className="sm:col-span-2 self-start" onClick={() => setForm((c) => ({ ...c, projects: c.projects.filter((_, i) => i !== index) }))}>Remove</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setForm((c) => ({ ...c, projects: [...c.projects, { id: newId(), name: "", description: null, tech: [], url: null }] }))}>Add project</Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Certifications</CardTitle>
        <div className="mt-lg flex flex-col gap-lg">
          {form.certifications.map((item, index) => (
            <div key={item.id} className="grid gap-md rounded-md border border-light-outline-variant p-lg dark:border-dark-outline-variant sm:grid-cols-2">
              <Input aria-label="Certification name" placeholder="Name" value={item.name} onChange={(e) => setForm((c) => ({ ...c, certifications: patchItem(c.certifications, index, { name: e.target.value }) }))} />
              <Input aria-label="Issuer" placeholder="Issuer" value={item.issuer ?? ""} onChange={(e) => setForm((c) => ({ ...c, certifications: patchItem(c.certifications, index, { issuer: e.target.value || null }) }))} />
              <Input aria-label="Issued" placeholder="YYYY-MM" value={item.issued ?? ""} onChange={(e) => setForm((c) => ({ ...c, certifications: patchItem(c.certifications, index, { issued: e.target.value || null }) }))} />
              <Input aria-label="Expires" placeholder="YYYY-MM" value={item.expires ?? ""} onChange={(e) => setForm((c) => ({ ...c, certifications: patchItem(c.certifications, index, { expires: e.target.value || null }) }))} />
              <Input aria-label="Credential ID" placeholder="Credential ID" value={item.credentialId ?? ""} onChange={(e) => setForm((c) => ({ ...c, certifications: patchItem(c.certifications, index, { credentialId: e.target.value || null }) }))} />
              <Input aria-label="Certification URL" placeholder="https://" value={item.url ?? ""} onChange={(e) => setForm((c) => ({ ...c, certifications: patchItem(c.certifications, index, { url: e.target.value || null }) }))} />
              <Button type="button" variant="ghost" size="sm" className="sm:col-span-2 self-start" onClick={() => setForm((c) => ({ ...c, certifications: c.certifications.filter((_, i) => i !== index) }))}>Remove</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setForm((c) => ({ ...c, certifications: [...c.certifications, { id: newId(), name: "", issuer: null, issued: null, expires: null, credentialId: null, url: null }] }))}>Add certification</Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Achievements</CardTitle>
        <div className="mt-lg flex flex-col gap-lg">
          {form.achievements.map((item, index) => (
            <div key={item.id} className="grid gap-md rounded-md border border-light-outline-variant p-lg dark:border-dark-outline-variant sm:grid-cols-2">
              <Input aria-label="Achievement title" placeholder="Title" value={item.title} onChange={(e) => setForm((c) => ({ ...c, achievements: patchItem(c.achievements, index, { title: e.target.value }) }))} />
              <Input aria-label="Achievement date" placeholder="YYYY-MM" value={item.date ?? ""} onChange={(e) => setForm((c) => ({ ...c, achievements: patchItem(c.achievements, index, { date: e.target.value || null }) }))} />
              <Textarea aria-label="Achievement description" className="sm:col-span-2" rows={2} value={item.description ?? ""} onChange={(e) => setForm((c) => ({ ...c, achievements: patchItem(c.achievements, index, { description: e.target.value || null }) }))} />
              <Button type="button" variant="ghost" size="sm" className="sm:col-span-2 self-start" onClick={() => setForm((c) => ({ ...c, achievements: c.achievements.filter((_, i) => i !== index) }))}>Remove</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setForm((c) => ({ ...c, achievements: [...c.achievements, { id: newId(), title: "", date: null, description: null }] }))}>Add achievement</Button>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-lg">
        <Button type="submit" disabled={saveState === "saving"}>
          {saveState === "saving" ? "Saving…" : profile ? "Save changes" : "Create profile"}
        </Button>
        {saveState === "saved" ? (
          <span role="status" className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Profile saved.
          </span>
        ) : null}
        {saveError ? (
          <span role="alert" className="font-body text-body-sm text-light-error dark:text-dark-error">
            {saveError}
          </span>
        ) : null}
      </div>

      <MasterCvPanel />
    </form>
  );
}
