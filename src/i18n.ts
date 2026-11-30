export type Language = 'zh-CN' | 'en';
export type Translation = readonly [chinese: string, english: string];

let language: Language = 'zh-CN';

export function setLanguage(next: Language) {
  language = next;
}

export function t(chinese: string, english: string) {
  return language === 'en' ? english : chinese;
}

export function staticTranslations() {
  const entries = Array.from(document.querySelectorAll<HTMLElement>('[data-en], [data-en-label], [data-en-content]')).map((element) => ({
    element, text: element.textContent ?? '', label: element.getAttribute('aria-label') ?? '', content: element.getAttribute('content') ?? '',
  }));
  return () => {
    for (const { element, text, label, content } of entries) {
      const { en, enLabel, enContent } = element.dataset;
      if (en !== undefined) element.textContent = t(text, en);
      if (enLabel !== undefined) element.setAttribute('aria-label', t(label, enLabel));
      if (enContent !== undefined) element.setAttribute('content', t(content, enContent));
    }
    document.documentElement.lang = language;
  };
}
