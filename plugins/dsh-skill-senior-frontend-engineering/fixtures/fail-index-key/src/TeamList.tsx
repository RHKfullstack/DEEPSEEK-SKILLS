type Member = { id: string; name: string };

export function TeamList({ members }: { members: Member[] }) {
  return (
    <ul>
      {members.map((member, index) => (
        <li key={index}>{member.name}</li>
      ))}
    </ul>
  );
}
