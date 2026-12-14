'use client';

import { useState, type FormEvent } from 'react';

interface WorkExperienceItem {
  id: string;
  role: string;
  company: string;
  period: string;
  location: string;
  summary: string;
}

interface EducationItem {
  id: string;
  degree: string;
  institution: string;
  period: string;
  grade: string;
}

interface ProjectItem {
  id: string;
  name: string;
  description: string;
}

const INITIAL_EXPERIENCE: WorkExperienceItem[] = [
  {
    id: 'exp-1',
    role: 'Lead Product Designer',
    company: 'Pathao',
    period: '2023 – Present',
    location: 'Dhaka',
    summary:
      'Led design system unification across 4 merchant and logistics apps; reduced UI QA defects by 38%.',
  },
  {
    id: 'exp-2',
    role: 'Senior UI Engineer',
    company: 'Chaldal',
    period: '2020 – 2023',
    location: 'Dhaka',
    summary:
      'Built internal warehouse dispatch tools and accessible React component primitives.',
  },
];

const INITIAL_EDUCATION: EducationItem[] = [
  {
    id: 'edu-1',
    degree: 'B.Sc. in Computer Science & Engineering',
    institution: 'Bangladesh University of Engineering and Technology (BUET)',
    period: '2015 – 2019',
    grade: 'CGPA 3.78 / 4.00',
  },
];

const INITIAL_SKILLS: string[] = [
  'Design Systems',
  'Figma Tokens',
  'TypeScript',
  'React',
  'Tailwind CSS',
  'WCAG 2.2 AA',
];

const INITIAL_PROJECTS: ProjectItem[] = [
  {
    id: 'proj-1',
    name: 'design-tokens-engine',
    description:
      'Open-source W3C DTCG token compiler for Tailwind & CSS variables (420+ GitHub stars).',
  },
  {
    id: 'proj-2',
    name: 'accessible-primitives',
    description: 'Zero-dependency keyboard-navigable combobox and dialog primitives.',
  },
];

const inputClass =
  'h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const inputSmClass =
  'h-8 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const textareaClass =
  'w-full p-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const textareaSmClass =
  'p-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const addToggleClass =
  'h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change';

const submitSmClass =
  'self-end h-7 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95';

/**
 * Master professional profile: personal info, summary, experience,
 * education, skills, projects, certifications and achievements — all
 * editable with inline add forms and an unsaved/saving/synced status.
 * Renders its own sticky header (the Save action is page state), so the
 * shell topbar stands aside on this route.
 */
export default function Profile() {
  const [fullName, setFullName] = useState('Arifur Rahman');
  const [headlineRole, setHeadlineRole] = useState(
    'Senior Product Designer & Design Systems Lead'
  );
  const [email, setEmail] = useState('arifur.rahman@gmail.com');
  const [location, setLocation] = useState('Dhaka, Bangladesh (Remote-ready)');
  const [summary, setSummary] = useState(
    'Product designer with 7+ years of experience building developer tools, multi-brand design systems, and high-density B2B productivity workflows. Proven track record shipping accessible component architectures and measurable conversion improvements.'
  );

  const [experiences, setExperiences] = useState<WorkExperienceItem[]>(INITIAL_EXPERIENCE);
  const [educationList, setEducationList] = useState<EducationItem[]>(INITIAL_EDUCATION);
  const [skills, setSkills] = useState<string[]>(INITIAL_SKILLS);
  const [projects, setProjects] = useState<ProjectItem[]>(INITIAL_PROJECTS);

  // Inline add states
  const [addingRole, setAddingRole] = useState(false);
  const [newRole, setNewRole] = useState({ role: '', company: '', period: '', location: '', summary: '' });

  const [addingEducation, setAddingEducation] = useState(false);
  const [newEducation, setNewEducation] = useState({
    degree: '',
    institution: '',
    period: '',
    grade: '',
  });

  const [addingSkill, setAddingSkill] = useState(false);
  const [newSkill, setNewSkill] = useState('');

  const [addingProject, setAddingProject] = useState(false);
  const [newProject, setNewProject] = useState({ name: '', description: '' });

  const [syncStatus, setSyncStatus] = useState<'synced' | 'unsaved' | 'saving'>('synced');

  const markDirty = () => {
    if (syncStatus === 'synced') setSyncStatus('unsaved');
  };

  const handleSaveProfile = () => {
    setSyncStatus('saving');
    setTimeout(() => {
      setSyncStatus('synced');
    }, 350);
  };

  const handleAddRole = (e: FormEvent) => {
    e.preventDefault();
    if (!newRole.role.trim() || !newRole.company.trim()) return;
    setExperiences((prev) => [
      {
        id: `exp-${Date.now()}`,
        role: newRole.role.trim(),
        company: newRole.company.trim(),
        period: newRole.period.trim() || '2026 – Present',
        location: newRole.location.trim() || 'Remote',
        summary: newRole.summary.trim() || 'Key responsibilities and measurable outcomes.',
      },
      ...prev,
    ]);
    setNewRole({ role: '', company: '', period: '', location: '', summary: '' });
    setAddingRole(false);
    markDirty();
  };

  const handleAddEducation = (e: FormEvent) => {
    e.preventDefault();
    if (!newEducation.degree.trim() || !newEducation.institution.trim()) return;
    setEducationList((prev) => [
      ...prev,
      {
        id: `edu-${Date.now()}`,
        degree: newEducation.degree.trim(),
        institution: newEducation.institution.trim(),
        period: newEducation.period.trim() || '2019 – 2023',
        grade: newEducation.grade.trim(),
      },
    ]);
    setNewEducation({ degree: '', institution: '', period: '', grade: '' });
    setAddingEducation(false);
    markDirty();
  };

  const handleAddSkill = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newSkill.trim();
    if (!trimmed || skills.includes(trimmed)) return;
    setSkills((prev) => [...prev, trimmed]);
    setNewSkill('');
    setAddingSkill(false);
    markDirty();
  };

  const handleAddProject = (e: FormEvent) => {
    e.preventDefault();
    if (!newProject.name.trim()) return;
    setProjects((prev) => [
      ...prev,
      {
        id: `proj-${Date.now()}`,
        name: newProject.name.trim(),
        description: newProject.description.trim() || 'Project overview and impact.',
      },
    ]);
    setNewProject({ name: '', description: '' });
    setAddingProject(false);
    markDirty();
  };

  return (
    <>
      {/* Responsive Sticky Header (owned by this screen: save/sync is stateful) */}
      <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
        {/* Mobile Header */}
        <div className="flex lg:hidden items-center justify-between w-full">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Personal Profile
          </span>
          <button
            type="button"
            onClick={handleSaveProfile}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95"
          >
            <span className="font-label text-label-md">
              {syncStatus === 'saving' ? 'Saving...' : 'Save'}
            </span>
          </button>
        </div>

        {/* Desktop Header */}
        <div className="hidden lg:flex items-center justify-between w-full">
          <nav aria-label="Breadcrumb" className="flex items-center gap-sm">
            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Workspace
            </span>
            <span
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            >
              /
            </span>
            <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
              Personal Profile
            </span>
          </nav>
          <div className="flex items-center gap-md">
            <span
              role="status"
              className={`font-mono text-mono-sm ${
                syncStatus === 'synced'
                  ? 'text-success'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
              }`}
            >
              {syncStatus === 'synced'
                ? 'Master profile synced'
                : syncStatus === 'saving'
                ? 'Syncing changes...'
                : 'Unsaved changes'}
            </span>
            <button
              type="button"
              onClick={handleSaveProfile}
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:opacity-95 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2"
            >
              <span className="font-label text-label-md">Save Profile</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
          {/* Desktop Page Heading */}
          <div className="hidden lg:flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Master Professional Profile
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Single source of truth used for AI CV tailoring, evidence verification, and cover
              letter drafts.
            </p>
          </div>

          {/* 1. Personal Information */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md lg:gap-lg">
            <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Personal information
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-md lg:gap-lg">
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor="prof-name"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Full name
                </label>
                <input
                  id="prof-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    markDirty();
                  }}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor="prof-title"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Headline role
                </label>
                <input
                  id="prof-title"
                  type="text"
                  value={headlineRole}
                  onChange={(e) => {
                    setHeadlineRole(e.target.value);
                    markDirty();
                  }}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor="prof-email"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Email
                </label>
                <input
                  id="prof-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    markDirty();
                  }}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor="prof-location"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Location
                </label>
                <input
                  id="prof-location"
                  type="text"
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value);
                    markDirty();
                  }}
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* 2. Professional Summary */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-md">
            <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Professional summary
            </h2>
            <textarea
              rows={3}
              aria-label="Professional summary"
              value={summary}
              onChange={(e) => {
                setSummary(e.target.value);
                markDirty();
              }}
              className={textareaClass}
            />
          </section>

          {/* 3. Work Experience & 4. Education */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg lg:gap-xl">
            <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Work experience
                </h2>
                <button
                  type="button"
                  onClick={() => setAddingRole((prev) => !prev)}
                  className={addToggleClass}
                >
                  <span className="font-label text-label-sm">
                    {addingRole ? 'Cancel' : '+ Add role'}
                  </span>
                </button>
              </div>

              {addingRole && (
                <form
                  onSubmit={handleAddRole}
                  className="p-md rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-sm"
                >
                  <input
                    type="text"
                    placeholder="Role title (e.g. Staff Product Designer)"
                    aria-label="Role title"
                    value={newRole.role}
                    onChange={(e) => setNewRole((p) => ({ ...p, role: e.target.value }))}
                    className={inputSmClass}
                  />
                  <div className="grid grid-cols-2 gap-sm">
                    <input
                      type="text"
                      placeholder="Company"
                      aria-label="Company"
                      value={newRole.company}
                      onChange={(e) => setNewRole((p) => ({ ...p, company: e.target.value }))}
                      className={inputSmClass}
                    />
                    <input
                      type="text"
                      placeholder="Period (e.g. 2024 – Present)"
                      aria-label="Period"
                      value={newRole.period}
                      onChange={(e) => setNewRole((p) => ({ ...p, period: e.target.value }))}
                      className={inputSmClass}
                    />
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Key impact & deliverables"
                    aria-label="Key impact and deliverables"
                    value={newRole.summary}
                    onChange={(e) => setNewRole((p) => ({ ...p, summary: e.target.value }))}
                    className={textareaSmClass}
                  />
                  <button type="submit" className={submitSmClass}>
                    Save role
                  </button>
                </form>
              )}

              <div className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {experiences.map((exp) => (
                  <div key={exp.id} className="py-sm first:pt-0 last:pb-0 flex flex-col gap-xs">
                    <span className="font-label text-label-lg lg:font-title lg:text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {exp.role} · {exp.company}
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {exp.period} · {exp.location}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {exp.summary}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Education
                </h2>
                <button
                  type="button"
                  onClick={() => setAddingEducation((prev) => !prev)}
                  className={addToggleClass}
                >
                  <span className="font-label text-label-sm">
                    {addingEducation ? 'Cancel' : '+ Add degree'}
                  </span>
                </button>
              </div>

              {addingEducation && (
                <form
                  onSubmit={handleAddEducation}
                  className="p-md rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-sm"
                >
                  <input
                    type="text"
                    placeholder="Degree (e.g. M.Sc. HCI)"
                    aria-label="Degree"
                    value={newEducation.degree}
                    onChange={(e) => setNewEducation((p) => ({ ...p, degree: e.target.value }))}
                    className={inputSmClass}
                  />
                  <input
                    type="text"
                    placeholder="Institution"
                    aria-label="Institution"
                    value={newEducation.institution}
                    onChange={(e) =>
                      setNewEducation((p) => ({ ...p, institution: e.target.value }))
                    }
                    className={inputSmClass}
                  />
                  <div className="grid grid-cols-2 gap-sm">
                    <input
                      type="text"
                      placeholder="Years"
                      aria-label="Years"
                      value={newEducation.period}
                      onChange={(e) => setNewEducation((p) => ({ ...p, period: e.target.value }))}
                      className={inputSmClass}
                    />
                    <input
                      type="text"
                      placeholder="CGPA / Honors"
                      aria-label="CGPA or honors"
                      value={newEducation.grade}
                      onChange={(e) => setNewEducation((p) => ({ ...p, grade: e.target.value }))}
                      className={inputSmClass}
                    />
                  </div>
                  <button type="submit" className={submitSmClass}>
                    Save degree
                  </button>
                </form>
              )}

              <div className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {educationList.map((edu) => (
                  <div key={edu.id} className="py-sm first:pt-0 last:pb-0 flex flex-col gap-xs">
                    <span className="font-label text-label-lg lg:font-title lg:text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {edu.degree}
                    </span>
                    <span className="font-body text-body-sm lg:text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {edu.institution}
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {edu.period}
                      {edu.grade ? ` · ${edu.grade}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* 5. Skills & 6. Projects */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg lg:gap-xl">
            <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Skills
                </h2>
                <button
                  type="button"
                  onClick={() => setAddingSkill((prev) => !prev)}
                  className={addToggleClass}
                >
                  <span className="font-label text-label-sm">
                    {addingSkill ? 'Cancel' : '+ Add skill'}
                  </span>
                </button>
              </div>

              {addingSkill && (
                <form onSubmit={handleAddSkill} className="flex items-center gap-sm">
                  <input
                    type="text"
                    placeholder="Add skill (e.g. Next.js)"
                    aria-label="Add skill"
                    value={newSkill}
                    onChange={(e) => setNewSkill(e.target.value)}
                    className={`flex-1 ${inputSmClass}`}
                  />
                  <button
                    type="submit"
                    className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95"
                  >
                    Add
                  </button>
                </form>
              )}

              <div className="flex flex-wrap gap-xs">
                {skills.map((skill) => (
                  <span
                    key={skill}
                    className="px-sm py-xs rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface text-label-sm lg:text-label-md font-label"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </section>

            <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Projects
                </h2>
                <button
                  type="button"
                  onClick={() => setAddingProject((prev) => !prev)}
                  className={addToggleClass}
                >
                  <span className="font-label text-label-sm">
                    {addingProject ? 'Cancel' : '+ Add project'}
                  </span>
                </button>
              </div>

              {addingProject && (
                <form
                  onSubmit={handleAddProject}
                  className="p-md rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-sm"
                >
                  <input
                    type="text"
                    placeholder="Project name"
                    aria-label="Project name"
                    value={newProject.name}
                    onChange={(e) => setNewProject((p) => ({ ...p, name: e.target.value }))}
                    className={inputSmClass}
                  />
                  <textarea
                    rows={2}
                    placeholder="Short description or GitHub link"
                    aria-label="Project description"
                    value={newProject.description}
                    onChange={(e) =>
                      setNewProject((p) => ({ ...p, description: e.target.value }))
                    }
                    className={textareaSmClass}
                  />
                  <button type="submit" className={submitSmClass}>
                    Save project
                  </button>
                </form>
              )}

              <div className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {projects.map((project) => (
                  <div key={project.id} className="py-sm first:pt-0 last:pb-0 flex flex-col gap-xs">
                    <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {project.name}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {project.description}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* 7. Certifications & 8. Achievements */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg lg:gap-xl">
            <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-md">
              <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Certifications
              </h2>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  IAAP Certified Professional in Accessibility Core Competencies (CPACC)
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Issued 2024 · Valid through 2027
                </span>
              </div>
            </section>

            <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-md">
              <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Achievements
              </h2>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Speaker, Design Systems Asia 2025
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Presented &ldquo;Multi-Surface Token Governance at Scale&rdquo; to 350+ product
                  engineers and designers.
                </span>
              </div>
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
