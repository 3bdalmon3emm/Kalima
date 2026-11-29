import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import axios from '@/api/axios';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { pickedTeacher, setPickedTeacher } from '@/components/admin/exams/api';

// For an assistant: whose exams, students and appeals to show. With one
// teacher it only names them; with several the assistant picks one or all.
export default function AssistantTeacherPicker() {
    const { t, i18n } = useTranslation('exams');
    const [teachers, setTeachers] = useState(null);
    const [picked, setPicked] = useState(pickedTeacher());

    useEffect(() => {
        axios.get('/exam-teacher/teachers').then((res) => {
            const list = res.data.data || [];
            setTeachers(list);
            // A teacher no longer linked is forgotten.
            if (picked && !list.some((x) => String(x.id) === picked)) { setPickedTeacher(''); setPicked(''); }
        }).catch(() => setTeachers([]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (!teachers?.length) return null;
    const choose = (value) => {
        const id = value === 'all' ? '' : value;
        setPickedTeacher(id);
        setPicked(id);
    };

    return (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3" dir={i18n.dir()}>
            <Users className="h-5 w-5 text-primary" />
            <span className="text-sm font-medium">{t('assistantPicker.label')}</span>
            {teachers.length === 1 ? (
                <span className="text-sm font-semibold">{teachers[0].name}</span>
            ) : (
                <Select value={picked || 'all'} onValueChange={choose} dir={i18n.dir()}>
                    <SelectTrigger className="h-9 w-64"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">{t('assistantPicker.all')}</SelectItem>
                        {teachers.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}
                    </SelectContent>
                </Select>
            )}
        </div>
    );
}
