/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Strongly typed 2-tier i18n schema:
 * - Tier 1: 36 lazy-loaded built-in locales (24 Indian+En/Hinglish + 12 Global)
 * - Tier 2: 150+ ISO 639-1 world languages via cached on-demand server translation
 * Strictly separate from Assistant Reply Language (`preferredLanguage`).
 */

export type Tier1IndianLanguageCode =
  | 'en'
  | 'hi'
  | 'hi-Latn'
  | 'as'
  | 'bn'
  | 'brx'
  | 'doi'
  | 'gu'
  | 'kn'
  | 'ks'
  | 'kok'
  | 'mai'
  | 'ml'
  | 'mni'
  | 'mr'
  | 'ne'
  | 'or'
  | 'pa'
  | 'sa'
  | 'sat'
  | 'sd'
  | 'ta'
  | 'te'
  | 'ur';

export type Tier1GlobalLanguageCode =
  | 'es'
  | 'fr'
  | 'de'
  | 'pt'
  | 'ru'
  | 'ar'
  | 'zh'
  | 'ja'
  | 'ko'
  | 'id'
  | 'tr'
  | 'vi';

export type Tier1UiLanguageCode = Tier1IndianLanguageCode | Tier1GlobalLanguageCode;

export type UiLanguageCode = Tier1UiLanguageCode | (string & {});

export type UiDirection = 'ltr' | 'rtl';

export interface UiLanguageMeta {
  code: UiLanguageCode;
  nameEn: string;
  nameNative: string;
  dir: UiDirection;
  group: 'indian' | 'global' | 'world';
  tier: 1 | 2;
}

export type TranslationKey =
  | 'app.newChat'
  | 'app.home'
  | 'app.settings'
  | 'app.privacy'
  | 'app.feedback'
  | 'app.close'
  | 'app.save'
  | 'app.cancel'
  | 'app.back'
  | 'app.search'
  | 'app.send'
  | 'app.loading'
  | 'app.errorGeneric'
  | 'app.retry'
  | 'app.copy'
  | 'app.delete'
  | 'app.rename'
  | 'app.select'
  | 'nav.chats'
  | 'nav.models'
  | 'nav.tools'
  | 'nav.darkMode'
  | 'nav.lightMode'
  | 'nav.liveVoice'
  | 'nav.sendFeedback'
  | 'nav.privacyPolicy'
  | 'nav.support'
  | 'chat.placeholder'
  | 'chat.thoughts'
  | 'chat.stopGenerating'
  | 'settings.title'
  | 'settings.languagesSection'
  | 'settings.uiLanguageLabel'
  | 'settings.uiLanguageHint'
  | 'settings.uiLanguageSearchPlaceholder'
  | 'settings.uiLanguageTier1Label'
  | 'settings.uiLanguageTier2Label'
  | 'settings.uiLanguageIndianGroup'
  | 'settings.uiLanguageGlobalGroup'
  | 'settings.modelGroupChat'
  | 'settings.modelGroupReasoning'
  | 'settings.modelGroupCoding'
  | 'settings.uiLanguageTranslating'
  | 'settings.uiLanguageCachedBadge'
  | 'settings.uiLanguageNoResults'
  | 'settings.replyLanguageLabel'
  | 'settings.replyLanguageHint'
  | 'settings.rtlBadge'
  | 'settings.ltrBadge'
  | 'settings.appearance'
  | 'settings.advancedKeys'
  | 'settings.feedbackSupport'
  | 'settings.openLanguagePage'
  | 'settings.autoDetect'
  | 'privacy.title'
  | 'privacy.contactHeading'
  | 'privacy.sendEmail'
  | 'privacy.giveFeedback'
  | 'privacy.clearHistory'
  | 'feedback.title'
  | 'feedback.submit'
  | 'feedback.thankYou'
  | 'feedback.messagePlaceholder'
  | 'feedback.contactPlaceholder'
  | 'feedback.emailFallback'
  | 'live.duplexLabel'
  | 'live.duplexNote'
  | 'live.translateLabel'
  | 'live.translateNote'
  | 'errors.network'
  | 'errors.unauthorized'
  | 'errors.rateLimited';

export type TranslationDictionary = Record<TranslationKey, string>;
