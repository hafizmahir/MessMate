import { useMemo } from 'react';
import type { LanguageCode } from '../types/messmate';
import { getDict, type TranslationDict } from '../locales/translations';

export function useTranslation(language: LanguageCode): {
  lang: LanguageCode;
  t: TranslationDict;
} {
  return useMemo(
    () => ({
      lang: language,
      t: getDict(language),
    }),
    [language]
  );
}
