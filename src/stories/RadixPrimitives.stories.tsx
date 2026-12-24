import React, { useState } from 'react';
import type { Meta, StoryObj } from './storybookTypes';
import { AppBottomSheet, AppCollapsible, AppSwitch, AppTabs } from '../components/ui/RadixPrimitives';
import { ChevronDown, Sparkles, Brain, Cpu } from 'lucide-react';

const RadixShowcaseDemo: React.FC<{ initialDark?: boolean }> = ({ initialDark = true }) => {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [collapsibleOpen, setCollapsibleOpen] = useState(true);
  const [tab, setTab] = useState('activity');
  const [darkMode, setDarkMode] = useState(initialDark);

  return (
    <div className={darkMode ? 'dark' : 'light'}>
      <div className="w-[340px] rounded-[16px] bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">Indigo-Teal Theme</span>
          <AppSwitch checked={darkMode} onCheckedChange={setDarkMode} label="Toggle dark mode" />
        </div>

        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className="w-full min-h-[44px] rounded-[12px] accent-gradient-bg text-xs font-semibold px-3 cursor-pointer"
        >
          Open Model Picker Sheet
        </button>

        <AppCollapsible
          open={collapsibleOpen}
          onOpenChange={setCollapsibleOpen}
          trigger={
            <button
              type="button"
              aria-label="Toggle thinking summary"
              className="w-full min-h-[40px] px-3 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-between text-xs cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-teal-500" aria-hidden="true" />
                <span>Thought for 2s</span>
              </span>
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          }
        >
          <div className="mt-2 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3">
            <AppTabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Thinking details"
              items={[
                {
                  value: 'activity',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                      Activity
                    </span>
                  ),
                  content: <p className="pt-2 text-xs text-[var(--text-secondary)]">Routed via Auto Cascade (Groq -&gt; Gemini).</p>,
                },
                {
                  value: 'thoughts',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                      Thoughts
                    </span>
                  ),
                  content: <p className="pt-2 text-xs font-mono text-[var(--text-secondary)]">Verified TypeScript types before emitting reply.</p>,
                },
              ]}
            />
          </div>
        </AppCollapsible>

        <AppBottomSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Select Engine"
          subtitle="Radix Bottom Sheet with glass-sheet blur"
        >
          <p className="text-xs text-[var(--text-secondary)]">
            Clean single-scroll bottom sheet backed by Radix Dialog portal and Escape focus restoration.
          </p>
        </AppBottomSheet>
      </div>
    </div>
  );
};

const meta: Meta<typeof RadixShowcaseDemo> = {
  title: 'UI/RadixPrimitives',
  component: RadixShowcaseDemo,
};

export default meta;
type Story = StoryObj<typeof RadixShowcaseDemo>;

export const DarkMode: Story = {
  args: { initialDark: true },
};

export const LightMode: Story = {
  args: { initialDark: false },
};
