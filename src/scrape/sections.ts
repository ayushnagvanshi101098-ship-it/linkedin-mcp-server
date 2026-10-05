// src/scrape/sections.ts
export interface SectionConfig {
  urlSuffix: string;
  isOverlay: boolean;
}

export const PERSON_SECTIONS: Record<string, SectionConfig> = {
  main_profile:   { urlSuffix: "/",                          isOverlay: false },
  experience:     { urlSuffix: "/details/experience/",       isOverlay: false },
  education:      { urlSuffix: "/details/education/",        isOverlay: false },
  skills:         { urlSuffix: "/details/skills/",           isOverlay: false },
  honors:         { urlSuffix: "/details/honors/",           isOverlay: false },
  languages:      { urlSuffix: "/details/languages/",        isOverlay: false },
  certifications: { urlSuffix: "/details/certifications/",   isOverlay: false },
  projects:       { urlSuffix: "/details/projects/",         isOverlay: false },
  interests:      { urlSuffix: "/details/interests/",        isOverlay: false },
  posts:          { urlSuffix: "/recent-activity/all/",      isOverlay: false },
  contact_info:   { urlSuffix: "/overlay/contact-info/",     isOverlay: true  },
};

export const COMPANY_SECTIONS: Record<string, SectionConfig> = {
  main_profile: { urlSuffix: "/about/",       isOverlay: false },
  posts:        { urlSuffix: "/posts/?feedView=all", isOverlay: false },
  jobs:         { urlSuffix: "/jobs/",        isOverlay: false },
};

export function parseSectionsParam(
  raw: string | undefined,
  defaultSections: string[],
): string[] {
  if (!raw) return [...defaultSections];
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set(parts));
}

export function personUrl(username: string, section: string): string {
  const cfg = PERSON_SECTIONS[section];
  if (!cfg) throw new Error(`Unknown person section: ${section}`);
  return `https://www.linkedin.com/in/${encodeURIComponent(username)}${cfg.urlSuffix}`;
}

export function companyUrl(slug: string, section: string): string {
  const cfg = COMPANY_SECTIONS[section];
  if (!cfg) throw new Error(`Unknown company section: ${section}`);
  return `https://www.linkedin.com/company/${encodeURIComponent(slug)}${cfg.urlSuffix}`;
}
