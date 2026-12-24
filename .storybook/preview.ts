import type { Preview } from '../src/stories/storybookTypes';
import '../src/index.css';

const preview: Preview = {
  parameters: {
    layout: 'centered',
    backgrounds: {
      default: 'dark',
      values: [
        { name: 'dark', value: '#08090C' },
        { name: 'light', value: '#F8FAFC' },
      ],
    },
  },
};

export default preview;
