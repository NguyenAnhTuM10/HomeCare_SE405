import { createContext, useContext, useState, type ReactNode } from 'react';
import { Pressable, View, Text } from 'react-native';
import { Check } from 'lucide-react-native';
import { requiredJobChecklist as tasks } from '@homecare/shared';

const ChecklistContext = createContext<{
  drafts: Record<string, string[]>;
  update: (id: string, items: string[]) => void;
} | null>(null);

export function ChecklistProvider({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  function update(id: string, items: string[]) {
    setDrafts((prev) => ({ ...prev, [id]: items }));
  }
  return (
    <ChecklistContext.Provider value={{ drafts, update }}>{children}</ChecklistContext.Provider>
  );
}

export function useChecklist(id: string) {
  const context = useContext(ChecklistContext);
  if (!context) throw new Error('Missing ChecklistProvider');
  const checked = context.drafts[id] ?? [];
  return {
    checked,
    complete: tasks.every((task) => checked.includes(task.id)),
    tick: (items: string[]) => context.update(id, items),
  };
}

export function JobChecklist({ bookingId, busy }: { bookingId: string; busy: boolean }) {
  const { checked, tick } = useChecklist(bookingId);
  return (
    <View className="gap-4 rounded-2xl bg-white p-4">
      <Text className="text-lg font-bold">
        Kiểm tra bắt buộc · {checked.length}/{tasks.length}
      </Text>
      {tasks.map(({ id: task, label }) => {
        const on = checked.includes(task);
        return (
          <Pressable
            key={task}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            disabled={busy}
            className="min-h-11 flex-row items-center gap-3 py-1"
            onPress={() => {
              const next = on ? checked.filter((t) => t !== task) : [...checked, task];
              tick(next);
            }}
          >
            <View
              className={
                on ? 'rounded-md bg-sky-600 p-1' : 'h-6 w-6 rounded-md border border-slate-300'
              }
            >
              {on && <Check size={16} color="white" />}
            </View>
            <Text className="flex-1">{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
