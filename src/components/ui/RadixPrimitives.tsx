import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import * as Collapsible from '@radix-ui/react-collapsible';
import * as Switch from '@radix-ui/react-switch';
import { X } from 'lucide-react';

export interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
  testId?: string;
  closeLabel?: string;
}

export const AppDialog: React.FC<AppDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  maxWidthClass = 'max-w-2xl',
  testId,
  closeLabel = 'Close dialog',
}) => {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-black/75 backdrop-blur-sm animate-fadeIn" />
        <Dialog.Content
          data-testid={testId}
          aria-describedby={description ? undefined : undefined}
          className={`fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-1.5rem)] ${maxWidthClass} max-h-[88dvh] flex flex-col rounded-[16px] glass-sheet text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden focus:outline-none`}
        >
          <div className="flex items-start justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-slate-200 dark:border-[#262935] shrink-0">
            <div className="min-w-0">
              <Dialog.Title className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100 truncate">
                {title}
              </Dialog.Title>
              {description && (
                <Dialog.Description className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label={closeLabel}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-[#1a1e2a] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-[#2d3345] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain-y custom-scrollbar p-4 sm:p-5">
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export interface AppBottomSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  testId?: string;
  closeLabel?: string;
}

export const AppBottomSheet: React.FC<AppBottomSheetProps> = ({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
  testId,
  closeLabel = 'Close bottom sheet',
}) => {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-sm animate-fadeIn" />
        <Dialog.Content
          data-testid={testId}
          className="fixed inset-x-0 bottom-0 sm:inset-x-auto sm:left-1/2 sm:bottom-4 sm:-translate-x-1/2 z-50 w-full sm:w-[min(92vw,34rem)] max-h-[84dvh] flex flex-col rounded-t-[20px] sm:rounded-[20px] glass-sheet text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden safe-bottom focus:outline-none animate-slideDown"
        >
          <div className="flex flex-col items-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
            <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
          </div>
          <div className="flex items-start justify-between gap-3 px-4 pb-3 border-b border-slate-200 dark:border-[#262935] shrink-0">
            <div className="min-w-0">
              <Dialog.Title className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate">
                {title}
              </Dialog.Title>
              {subtitle && (
                <Dialog.Description className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                  {subtitle}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label={closeLabel}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-[#1a1e2a] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-[#2d3345] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain-y custom-scrollbar p-4 space-y-3">
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export interface AppCollapsibleProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const AppCollapsible: React.FC<AppCollapsibleProps> = ({
  open,
  onOpenChange,
  trigger,
  children,
  className = '',
}) => {
  return (
    <Collapsible.Root open={open} onOpenChange={onOpenChange} className={className}>
      <Collapsible.Trigger asChild>{trigger}</Collapsible.Trigger>
      <Collapsible.Content className="overflow-hidden data-[state=open]:animate-fadeIn">
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  );
};

export interface AppTabItem {
  value: string;
  label: React.ReactNode;
  badge?: React.ReactNode;
  content: React.ReactNode;
}

export interface AppTabsProps {
  value: string;
  onValueChange: (value: string) => void;
  items: AppTabItem[];
  ariaLabel: string;
  listClassName?: string;
  panelClassName?: string;
}

export const AppTabs: React.FC<AppTabsProps> = ({
  value,
  onValueChange,
  items,
  ariaLabel,
  listClassName = '',
  panelClassName = '',
}) => {
  return (
    <Tabs.Root value={value} onValueChange={onValueChange}>
      <Tabs.List
        aria-label={ariaLabel}
        className={`inline-flex items-center gap-1 p-1 rounded-[12px] bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935] ${listClassName}`}
      >
        {items.map((item) => (
          <Tabs.Trigger
            key={item.value}
            value={item.value}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-[10px] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-600 data-[state=active]:to-teal-600 data-[state=active]:text-white transition-all cursor-pointer"
          >
            {item.label}
            {item.badge}
          </Tabs.Trigger>
        ))}
      </Tabs.List>

      {items.map((item) => (
        <Tabs.Content key={item.value} value={item.value} className={panelClassName}>
          {item.content}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
};

export interface AppSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  id?: string;
  disabled?: boolean;
  title?: string;
}

export const AppSwitch: React.FC<AppSwitchProps> = ({
  checked,
  onCheckedChange,
  label,
  id,
  disabled = false,
  title,
}) => {
  return (
    <Switch.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      title={title}
      aria-label={label}
      className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-slate-300 dark:border-[#2d3345] bg-slate-200 dark:bg-[#1a1e2a] transition-colors data-[state=checked]:bg-gradient-to-r data-[state=checked]:from-indigo-600 data-[state=checked]:to-teal-500 data-[state=checked]:border-transparent disabled:opacity-50 disabled:cursor-not-allowed"
    >
      <Switch.Thumb className="pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-1 data-[state=checked]:translate-x-6" />
    </Switch.Root>
  );
};
