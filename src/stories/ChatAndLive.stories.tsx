import React from 'react';
import type { Meta, StoryObj } from './storybookTypes';
import { ProcessStepsIndicator } from '../components/ProcessStepsIndicator';

const ThinkingSummaryStoryWrapper: React.FC<{ hasThought?: boolean; isStreaming?: boolean }> = ({
  hasThought = true,
  isStreaming = false,
}) => (
  <div className="dark w-[340px] p-4 rounded-[16px] bg-[#08090C] text-slate-100 border border-[#262935]">
    <ProcessStepsIndicator
      hasFinalText={!isStreaming}
      isStreaming={isStreaming}
      thought={hasThought ? 'Step 1: Compare edge tokens.\nStep 2: Preserve Thoughts tab isolation.' : undefined}
      steps={[
        { id: '1', phase: 'security', label: 'Security & Token Verification', status: 'done', latencyMs: 14 },
        { id: '2', phase: 'thinking', label: 'Reasoning Synthesis', status: isStreaming ? 'running' : 'done', latencyMs: 920 },
      ]}
    />
  </div>
);

const meta: Meta<typeof ThinkingSummaryStoryWrapper> = {
  title: 'Chat/ThinkingSummary',
  component: ThinkingSummaryStoryWrapper,
};

export default meta;
type Story = StoryObj<typeof ThinkingSummaryStoryWrapper>;

export const CompletedWithThoughts: Story = {
  args: { hasThought: true, isStreaming: false },
};

export const StreamingActive: Story = {
  args: { hasThought: false, isStreaming: true },
};
