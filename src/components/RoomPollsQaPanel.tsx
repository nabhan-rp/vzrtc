import { useMemo, useState, type FormEvent } from 'react';
import {
  Award,
  BarChart3,
  Check,
  CheckCircle2,
  HelpCircle,
  Plus,
  Send,
  ThumbsUp,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { RoomPoll, RoomQaItem, RoomRole } from '../types/rtc';
import { getRoomPermissions } from '../utils/rolesAndPermissions';

interface RoomPollsQaPanelProps {
  activeTab: 'polls' | 'qa';
  myClientId: string;
  myRole: RoomRole;
  polls: RoomPoll[];
  qaItems: RoomQaItem[];
  onCreatePoll: (payload: {
    mode: 'poll' | 'quiz';
    question: string;
    options: Array<{ id: string; text: string }>;
    correctOptionId?: string | null;
    allowMultiple: boolean;
    anonymous: boolean;
  }) => void;
  onVotePoll: (pollId: string, optionIds: string[]) => void;
  onClosePoll: (pollId: string) => void;
  onSubmitQa: (question: string, isAnonymous: boolean) => void;
  onUpvoteQa: (qaId: string) => void;
  onAnswerQa: (qaId: string, answerText: string) => void;
  onDismissQa: (qaId: string) => void;
  canPinQaForObs?: boolean;
  pinnedQaId?: string | null;
  onPinQaForObs?: (qaId: string | null) => void;
}

export function RoomPollsQaPanel({
  activeTab,
  myClientId,
  myRole,
  polls,
  qaItems,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onSubmitQa,
  onUpvoteQa,
  onAnswerQa,
  onDismissQa,
  canPinQaForObs = false,
  pinnedQaId = null,
  onPinQaForObs,
}: RoomPollsQaPanelProps) {
  const perms = useMemo(() => getRoomPermissions(myRole), [myRole]);

  // Poll/Quiz creation form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [mode, setMode] = useState<'poll' | 'quiz'>('poll');
  const [question, setQuestion] = useState('');
  const [optionTexts, setOptionTexts] = useState<string[]>(['', '']);
  const [correctIndex, setCorrectIndex] = useState<number>(0);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [anonymousPoll, setAnonymousPoll] = useState(false);

  // Q&A form state
  const [qaInput, setQaInput] = useState('');
  const [qaAnonymous, setQaAnonymous] = useState(false);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [answerDraft, setAnswerDraft] = useState('');

  const handleSubmitPoll = (e: FormEvent) => {
    e.preventDefault();
    const cleanQ = question.trim();
    const cleanedOptions = optionTexts
      .map((t, idx) => ({ id: `opt-${idx + 1}`, text: t.trim() }))
      .filter((o) => o.text.length > 0);
    if (!cleanQ || cleanedOptions.length < 2) return;

    const chosenCorrect =
      mode === 'quiz'
        ? cleanedOptions[Math.min(correctIndex, cleanedOptions.length - 1)]?.id || cleanedOptions[0].id
        : null;

    onCreatePoll({
      mode,
      question: cleanQ,
      options: cleanedOptions,
      correctOptionId: chosenCorrect,
      allowMultiple: mode === 'poll' ? allowMultiple : false,
      anonymous: anonymousPoll,
    });

    setQuestion('');
    setOptionTexts(['', '']);
    setCorrectIndex(0);
    setAllowMultiple(false);
    setAnonymousPoll(false);
    setShowCreateForm(false);
  };

  const handleSubmitQuestion = (e: FormEvent) => {
    e.preventDefault();
    const clean = qaInput.trim();
    if (!clean) return;
    onSubmitQa(clean, qaAnonymous);
    setQaInput('');
  };

  const sortedQa = useMemo(() => {
    return qaItems
      .filter((item) => item.status !== 'dismissed' || perms.canDismissQa)
      .slice()
      .sort((a, b) => {
        const rank = (s: RoomQaItem['status']) => (s === 'open' ? 0 : s === 'answered' ? 1 : 2);
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return b.upvoterIds.length - a.upvoterIds.length;
      });
  }, [qaItems, perms.canDismissQa]);

  if (activeTab === 'polls') {
    return (
      <div className="flex-1 flex flex-col min-h-0" data-testid="room-polls-panel">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between gap-2">
          <span className="text-xs text-slate-600 dark:text-slate-400">
            Bagian terpisah untuk jajak pendapat &amp; kuis interaktif
          </span>
          {perms.canCreatePollQuiz && (
            <button
              type="button"
              data-testid="room-open-create-poll-btn"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer shrink-0"
            >
              {showCreateForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showCreateForm ? 'Tutup' : 'Buat Baru'}</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {showCreateForm && perms.canCreatePollQuiz && (
            <form
              onSubmit={handleSubmitPoll}
              data-testid="room-create-poll-form"
              className="rounded-xl border border-blue-500/35 bg-blue-50/40 dark:bg-blue-500/5 p-3.5 space-y-3"
            >
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('poll')}
                  data-testid="poll-mode-poll-btn"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    mode === 'poll'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Polling Cepat
                </button>
                <button
                  type="button"
                  onClick={() => setMode('quiz')}
                  data-testid="poll-mode-quiz-btn"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    mode === 'quiz'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Mode Kuis (Ada Kunci)
                </button>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Pertanyaan {mode === 'quiz' ? 'Kuis' : 'Polling'}
                </label>
                <input
                  type="text"
                  required
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  data-testid="poll-question-input"
                  placeholder={
                    mode === 'quiz'
                      ? 'Contoh: Protokol enkripsi apa yang digunakan VZ Talk?'
                      : 'Contoh: Kapan jadwal sprint review berikutnya?'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Pilihan Jawaban {mode === 'quiz' ? '(pilih radio sebagai kunci jawaban benar)' : ''}
                </span>
                {optionTexts.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    {mode === 'quiz' && (
                      <input
                        type="radio"
                        name="quiz-correct-option"
                        checked={correctIndex === idx}
                        onChange={() => setCorrectIndex(idx)}
                        aria-label={`Tandai pilihan ${idx + 1} sebagai benar`}
                        className="accent-emerald-600 cursor-pointer"
                      />
                    )}
                    <input
                      type="text"
                      required={idx < 2}
                      value={opt}
                      onChange={(e) => {
                        const next = optionTexts.slice();
                        next[idx] = e.target.value;
                        setOptionTexts(next);
                      }}
                      data-testid={`poll-option-input-${idx}`}
                      placeholder={`Pilihan ${idx + 1}`}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs text-slate-900 dark:text-white"
                    />
                    {optionTexts.length > 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          setOptionTexts((prev) => prev.filter((_, i) => i !== idx));
                          if (correctIndex >= idx && correctIndex > 0) {
                            setCorrectIndex((c) => Math.max(0, c - 1));
                          }
                        }}
                        aria-label={`Hapus pilihan ${idx + 1}`}
                        className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}

                {optionTexts.length < 6 && (
                  <button
                    type="button"
                    onClick={() => setOptionTexts((prev) => [...prev, ''])}
                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    + Tambah pilihan
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700 dark:text-slate-300">
                {mode === 'poll' && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowMultiple}
                      onChange={(e) => setAllowMultiple(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Boleh pilih lebih dari satu</span>
                  </label>
                )}
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={anonymousPoll}
                    onChange={(e) => setAnonymousPoll(e.target.checked)}
                    className="rounded accent-blue-600"
                  />
                  <span>Respon anonim</span>
                </label>
              </div>

              <button
                type="submit"
                data-testid="poll-submit-create-btn"
                className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                {mode === 'quiz' ? 'Terbitkan Kuis ke Ruang' : 'Terbitkan Polling ke Ruang'}
              </button>
            </form>
          )}

          {polls.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#262B38] p-5 text-center space-y-2">
              <BarChart3 className="w-5 h-5 text-slate-400 mx-auto" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Belum ada Polling atau Kuis aktif
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Host dan Collaborator dapat meluncurkan jajak pendapat atau kuis berpenilaian kapan saja tanpa mengganggu arus obrolan.
              </p>
            </div>
          ) : (
            polls.map((poll) => {
              const myVotes = poll.votes[myClientId] || [];
              const totalVoters = Object.keys(poll.votes).length;
              const counts = new Map<string, number>();
              Object.values(poll.votes).forEach((arr) => {
                arr.forEach((oid) => counts.set(oid, (counts.get(oid) || 0) + 1));
              });
              const totalSelections = Array.from(counts.values()).reduce((a, b) => a + b, 0);
              const showQuizAnswer = poll.mode === 'quiz' && (myVotes.length > 0 || poll.status === 'closed');
              const isQuizCorrect =
                poll.mode === 'quiz' && Boolean(poll.correctOptionId && myVotes.includes(poll.correctOptionId));

              return (
                <div
                  key={poll.id}
                  data-testid={`poll-card-${poll.id}`}
                  className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {poll.mode === 'quiz' ? (
                          <Award className="w-3.5 h-3.5 text-indigo-500" />
                        ) : (
                          <BarChart3 className="w-3.5 h-3.5 text-blue-500" />
                        )}
                        <span className="text-slate-800 dark:text-slate-200 font-semibold">
                          {poll.mode === 'quiz' ? 'Kuis' : 'Polling'}
                        </span>
                        <span>·</span>
                        <span>{poll.status === 'closed' ? 'Ditutup' : 'Aktif'}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{totalVoters} suara</span>
                      </div>
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                        {poll.question}
                      </h3>
                    </div>

                    {perms.canCreatePollQuiz && poll.status === 'open' && (
                      <button
                        type="button"
                        onClick={() => onClosePoll(poll.id)}
                        className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline shrink-0 cursor-pointer"
                      >
                        Tutup
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {poll.options.map((opt) => {
                      const selected = myVotes.includes(opt.id);
                      const count = counts.get(opt.id) || 0;
                      const pct = totalSelections > 0 ? Math.round((count / totalSelections) * 100) : 0;
                      const isCorrectOpt = showQuizAnswer && poll.correctOptionId === opt.id;

                      const handleOptionClick = () => {
                        if (poll.status === 'closed') return;
                        if (poll.allowMultiple) {
                          const next = selected
                            ? myVotes.filter((id) => id !== opt.id)
                            : [...myVotes, opt.id];
                          if (next.length > 0) onVotePoll(poll.id, next);
                        } else {
                          onVotePoll(poll.id, [opt.id]);
                        }
                      };

                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={poll.status === 'closed'}
                          onClick={handleOptionClick}
                          data-testid={`poll-vote-${poll.id}-${opt.id}`}
                          className={`relative w-full text-left rounded-lg border px-3 py-2 overflow-hidden transition-colors cursor-pointer disabled:cursor-default ${
                            isCorrectOpt
                              ? 'border-emerald-500 bg-emerald-500/10'
                              : selected
                                ? 'border-blue-500 bg-blue-500/10'
                                : 'border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <div
                            className={`absolute inset-y-0 left-0 transition-all ${
                              isCorrectOpt ? 'bg-emerald-500/15' : 'bg-blue-500/10'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                          <div className="relative flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                              {selected && <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />}
                              {isCorrectOpt && !selected && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              )}
                              <span>{opt.text}</span>
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                              {pct}% ({count})
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {showQuizAnswer && myVotes.length > 0 && (
                    <p
                      className={`text-[11px] font-medium ${
                        isQuizCorrect
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {isQuizCorrect
                        ? 'Jawaban kuis Anda benar.'
                        : 'Jawaban Anda tercatat. Pilihan hijau adalah kunci jawaban benar.'}
                    </p>
                  )}

                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Oleh {poll.createdByName} · {poll.createdAt}
                    {poll.anonymous ? ' · Anonim' : ''}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // Q&A Tab
  return (
    <div className="flex-1 flex flex-col min-h-0" data-testid="room-qa-panel">
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {sortedQa.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#262B38] p-5 text-center space-y-2">
            <HelpCircle className="w-5 h-5 text-slate-400 mx-auto" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Belum ada pertanyaan Q&amp;A
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Ajukan pertanyaan terstruktur agar tidak tenggelam di obrolan. Peserta lain dapat memberi dukungan suara (upvote).
            </p>
          </div>
        ) : (
          sortedQa.map((item) => {
            const hasUpvoted = item.upvoterIds.includes(myClientId);
            return (
              <div
                key={item.id}
                data-testid={`qa-item-${item.id}`}
                className={`rounded-xl border p-3.5 space-y-2 ${
                  item.status === 'dismissed'
                    ? 'border-slate-200 dark:border-[#232732] opacity-55 bg-slate-50 dark:bg-[#0D1017]'
                    : item.status === 'answered'
                      ? 'border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/5'
                      : 'border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017]'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {item.isAnonymous ? 'Anonim' : item.authorName}
                      </span>
                      <span>·</span>
                      <span className="font-mono">{item.createdAt}</span>
                      {item.status === 'answered' && (
                        <>
                          <span>·</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Dijawab</span>
                        </>
                      )}
                      {item.status === 'dismissed' && (
                        <>
                          <span>·</span>
                          <span className="text-rose-500 font-medium">Diarsipkan</span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-900 dark:text-white leading-relaxed break-words">
                      {item.question}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onUpvoteQa(item.id)}
                    data-testid={`qa-upvote-${item.id}`}
                    className={`inline-flex flex-col items-center px-2 py-1 rounded-lg border text-[11px] font-mono tabular-nums shrink-0 cursor-pointer transition-colors ${
                      hasUpvoted
                        ? 'border-blue-500 bg-blue-600/15 text-blue-600 dark:text-blue-400'
                        : 'border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] text-slate-600 dark:text-slate-300 hover:border-blue-400'
                    }`}
                  >
                    <ThumbsUp className="w-3 h-3 mb-0.5" />
                    <span>{item.upvoterIds.length}</span>
                  </button>
                </div>

                {item.answerText && (
                  <div className="rounded-lg border border-emerald-500/25 bg-white dark:bg-[#11141B] px-3 py-2 text-xs space-y-0.5">
                    <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      Jawaban {item.answeredBy || 'Admin'}:
                    </p>
                    <p className="text-slate-700 dark:text-slate-200 break-words">{item.answerText}</p>
                  </div>
                )}

                {perms.canAnswerQa && item.status !== 'dismissed' && (
                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    {answeringId === item.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!answerDraft.trim()) return;
                          onAnswerQa(item.id, answerDraft.trim());
                          setAnswerDraft('');
                          setAnsweringId(null);
                        }}
                        className="w-full flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={answerDraft}
                          onChange={(e) => setAnswerDraft(e.target.value)}
                          placeholder="Tulis jawaban resmi..."
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs text-slate-900 dark:text-white"
                        />
                        <button
                          type="submit"
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                        >
                          Kirim
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnsweringId(null)}
                          className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setAnsweringId(item.id);
                            setAnswerDraft(item.answerText || '');
                          }}
                          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {item.answerText ? 'Ubah Jawaban' : 'Jawab Pertanyaan'}
                        </button>
                        {perms.canDismissQa && (
                          <button
                            type="button"
                            onClick={() => onDismissQa(item.id)}
                            className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                          >
                            Arsipkan
                          </button>
                        )}
                        {canPinQaForObs && onPinQaForObs && (
                          <button
                            type="button"
                            data-testid={`qa-pin-obs-${item.id}`}
                            onClick={() =>
                              onPinQaForObs(pinnedQaId === item.id ? null : item.id)
                            }
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer ${
                              pinnedQaId === item.id
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-600 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400'
                            }`}
                          >
                            <Tv className="w-3 h-3" />
                            <span>
                              {pinnedQaId === item.id ? 'Sedang Disorot OBS' : 'Sorot ke OBS'}
                            </span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Submit Q&A Form */}
      <form
        onSubmit={handleSubmitQuestion}
        data-testid="room-qa-submit-form"
        className="p-3 border-t border-slate-200 dark:border-[#232732] space-y-2"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={qaInput}
            onChange={(e) => setQaInput(e.target.value)}
            data-testid="room-qa-input"
            placeholder="Ajukan pertanyaan untuk narasumber..."
            className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs text-slate-900 dark:text-white"
          />
          <button
            type="submit"
            data-testid="room-qa-submit-btn"
            aria-label="Kirim pertanyaan Q&A"
            className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={qaAnonymous}
            onChange={(e) => setQaAnonymous(e.target.checked)}
            className="rounded accent-blue-600"
          />
          <span>Kirim pertanyaan secara anonim</span>
        </label>
      </form>
    </div>
  );
}
