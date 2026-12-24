import { useEffect, useState } from 'react';
import type { ProjectTypeOption } from '../shared/project';

export function useProjectTypes() {
  const [types, setTypes] = useState<ProjectTypeOption[]>([]);
  useEffect(() => {
    void window.projects.listTypes().then(result => {
      if (!result.ok) throw new Error(result.error);
      setTypes(result.value);
    }).catch(error => setTypes([{ id: '', folder: 'ProjectTypes', name: '读取失败', problem: String(error) }]));
  }, []);
  return types;
}
