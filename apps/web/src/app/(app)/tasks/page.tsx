import { redirect } from 'next/navigation';

/** What is to be done is in one place, the workbench. Whoever kept the address of the old list of tasks is taken there. */
export default function TasksPage() {
  redirect('/work');
}
