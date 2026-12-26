/**
 * The link between the board and the walk through open questions: which PRs have a question, and how to start on them.
 * The card that asks is the shared question card (src/decisionSet.tsx).
 * @req FR:reactor/decisions/interview
 * @req FR:reactor/decisions/interview.all
 */
import { createContext, useContext } from 'react';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';

export interface InterviewItem { set: QuestionSet; prKey: string; /** The name of the PR for the title. */ label: string }

/** Starts an interview for these PR keys; absent where no interview can open. @req FR:reactor/decisions/interview.where */
export const InterviewContext = createContext<{ start(keys: string[]): void; /** True when the PR has an open question. */ has(key: string): boolean } | undefined>(undefined);
export const useInterview = () => useContext(InterviewContext);
