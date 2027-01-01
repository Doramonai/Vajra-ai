/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared event constants and types for in-chat interactive quiz feedback.
 */

export const TATTVA_QUIZ_FEEDBACK_EVENT = 'tattva:quiz_feedback';

export interface QuizFeedbackEventDetail {
  type: 'answer' | 'reset';
  quizId: string;
  quizTitle: string;
  questionText?: string;
  isCorrect?: boolean;
  selectedOption?: string;
  correctOption?: string;
  explanation?: string;
  answeredCount: number;
  correctCount: number;
  totalQuestions: number;
  accuracyPercent: number;
}
