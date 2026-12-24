import type { ComponentType } from 'react';

export interface Meta<TComponent = ComponentType<never>> {
  title: string;
  component: TComponent;
  tags?: string[];
  parameters?: Record<string, unknown>;
}

export interface StoryObj<TComponent = ComponentType<never>> {
  args?: TComponent extends ComponentType<infer TProps> ? Partial<TProps> : Record<string, unknown>;
  name?: string;
  parameters?: Record<string, unknown>;
}

export interface StorybookConfig {
  stories: string[];
  addons: string[];
  framework: {
    name: string;
    options: Record<string, unknown>;
  };
  core?: {
    disableTelemetry?: boolean;
  };
}

export interface Preview {
  parameters?: Record<string, unknown>;
}
