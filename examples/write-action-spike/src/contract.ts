import type { EntityId } from '@statebloom/core';
import type { LocalStore } from '@statebloom/local-first';

export interface Project {
  readonly archived: boolean;
  readonly name: string;
}

export interface ProjectCardOptions {
  /** The project's id in `store`. */
  readonly id: EntityId;
  /** Read it in the template: it is a signal, and it can change. A viewer may change nothing. */
  readonly role: () => 'editor' | 'viewer';
  /** Made with `signalFactory: signal`, so a template that reads it renders again on a change. */
  readonly store: LocalStore<Project>;
}

/** What each `project-card.ts` exports. Returns a function that removes the card. */
export type MountProjectCard = (container: HTMLElement, options: ProjectCardOptions) => () => void;
