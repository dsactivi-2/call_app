
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { GoogleGenAI, Modality, Type, FunctionDeclaration } from '@google/genai';
import { TranscriptionEntry, ConnectionStatus } from './types';
import { 
  encode, 
  decode, 
  decodeAudioData, 
  createBlobFromAudioData 
} from './utils/audio-utils';
import { 
  Phone, PhoneOff, User, Mic, MicOff, Settings, Upload, 
  CheckCircle2, Database, LayoutDashboard, History, Link2, 
  UserPlus, Save, Sparkles, MessageSquare, Zap, Target,
  BookOpen, Building2, MapPin, Award, Info, Globe, Server, ExternalLink, Search, X, Filter, Terminal, Copy, Rocket, 
  Plus, Github, Layers, Box, Code2, ChevronRight, HardDrive, Bell
} from 'lucide-react';
import Papa from 'papaparse';

interface Candidate {
  id: string;
  name: string;
  experience: string;
  phone: string;
  status: 'Novo' | 'Pozvano' | 'Intervjuisano';
}

interface Agent {
  id: string;
  name: string;
  role: string;
  prompt: string;
  voice: 'Puck' | 'Zephyr' | 'Charon' | 'Kore' | 'Fenrir';
}

interface KnowledgeBase {
  companyInfo: string;
  locations: string;
  services: string;
  successStories: string;
}

interface ConversationLog {
  candidateId: string;
  candidateName: string;
  technicalSkills: string;
  languageLevel: string;
  summary: string;
  timestamp: string;
  clickupStatus: 'pending' | 'synced' | 'error';
}

const JobstepLogo = ({ className = "w-12 h-12" }: { className?: string }) => (
  <svg viewBox="0 0 300 300" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M70 220C90 170 210 170 230 220" stroke="currentColor" strokeWidth="20" strokeLinecap="round" />
    <path d="M115 75C110 130 140 200 220 200" stroke="currentColor" strokeWidth="20" strokeLinecap="round" />
    <circle cx="165" cy="115" r="35" fill="currentColor" />
    <circle cx="155" cy="105" r="12" fill="white" />
    <circle cx="125" cy="65" r="18" fill="currentColor" />
  </svg>
);

const DEFAULT_KB: KnowledgeBase = {
  companyInfo: "Jobstep je vodeća agencija za posredovanje u zapošljavanju u regiji. Specijalizirani smo za plasman medicinskog osoblja i zanatlija u Njemačku. Imamo preko 10 godina iskustva.",
  locations: "Glavni uredi su u Bihaću (ul. Bosanska) i Sarajevu (ul. Skenderija). Također imamo urede u Beogradu i Banja Luci.",
  services: "Pružamo potpunu podršku: odabir poslodavca, učenje njemačkog jezika u našim školama, prevod dokumentacije, nostrifikacija diplome i pomoć pri pronalasku smještaja u Njemačkoj.",
  successStories: "Preko 5000 kandidata smo uspješno plasirali u Njemačku. Surađujemo sa gigantima poput A.T.U i velikim kliničkim centrima."
};

const DEFAULT_AGENTS: Agent[] = [
  {
    id: 'goran',
    name: 'Goran (Majstor)',
    role: 'Tehnički regruter',
    voice: 'Puck',
    prompt: `Ti si Goran, veteran automehaničar iz Sarajeva koji radi za Jobstep. STIL: "Narodski". CILJ: Provjeri vještine i njemački.`
  },
  {
    id: 'vesna',
    name: 'Vesna (Administracija)',
    role: 'Viza i Nostrifikacija',
    voice: 'Zephyr',
    prompt: `Ti si Vesna iz Jobstep administracije. STIL: Profesionalna. CILJ: Objasni proces vize.`
  }
];

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'call' | 'database' | 'logs' | 'settings'>('database');
  const [status, setStatus] = useState<ConnectionStatus>(ConnectionStatus.DISCONNECTED);
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([
    { id: '1', name: 'Mustafa Karić', experience: '15 god, Mercedes-Benz, Bihać', phone: '+387 61 111 222', status: 'Novo' },
    { id: '2', name: 'Alen Hodžić', experience: '5 god, VAG grupa, Sarajevo', phone: '+387 62 333 444', status: 'Novo' },
    { id: '3', name: 'Emir Begović', experience: '10 god, Autolimarija, Banja Luka', phone: '+387 63 555 666', status: 'Novo' },
    { id: '4', name: 'Selma Mujić', experience: '4 god, Mehatronika, Tuzla', phone: '+387 60 777 888', status: 'Novo' }
  ]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'Svi' | 'Novo' | 'Intervjuisano'>('Svi');
  const [knowledgeBase, setKnowledgeBase] = useState<KnowledgeBase>(DEFAULT_KB);
  const [agents, setAgents] = useState<Agent[]>(DEFAULT_AGENTS);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(agents[0].id);
  const [logs, setLogs] = useState<ConversationLog[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [transcriptions, setTranscriptions] = useState<TranscriptionEntry[]>([]);
  const [isMuted, setIsMuted] = useState(false);

  // Audio refs
  const sessionRef = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);

  const filteredCandidates = useMemo(() => {
    return candidates.filter(c => {
      const matchesSearch = c.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            c.experience.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesStatus = statusFilter === 'Svi' || c.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [candidates, searchQuery, statusFilter]);

  const stopSession = useCallback(() => {
    if (sessionRef.current) { sessionRef.current.close(); sessionRef.current = null; }
    if (scriptProcessorRef.current) { scriptProcessorRef.current.disconnect(); scriptProcessorRef.current = null; }
    if (audioContextRef.current) { audioContextRef.current.close(); audioContextRef.current = null; }
    if (outputAudioContextRef.current) { outputAudioContextRef.current.close(); outputAudioContextRef.current = null; }
    sourcesRef.current.forEach(source => { try { source.stop(); } catch (e) {} });
    sourcesRef.current.clear();
    setStatus(ConnectionStatus.DISCONNECTED);
  }, []);

  const startSession = async (candidate: Candidate) => {
    try {
      setSelectedCandidate(candidate);
      setActiveTab('call');
      setStatus(ConnectionStatus.CONNECTING);
      setTranscriptions([]);
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      audioContextRef.current = inputCtx;
      outputAudioContextRef.current = outputCtx;
      
      const activeAgent = agents.find(a => a.id === selectedAgentId) || agents[0];
      const kbInfo = `O Jobstepu: ${knowledgeBase.companyInfo}. Usluge: ${knowledgeBase.services}.`;
      
      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          systemInstruction: activeAgent.prompt + "\n" + kbInfo + `\nZoveš kandidata: ${candidate.name}.`,
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: activeAgent.voice } } },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setStatus(ConnectionStatus.CONNECTED);
            const source = inputCtx.createMediaStreamSource(stream);
            const scriptProcessor = inputCtx.createScriptProcessor(4096, 1, 1);
            scriptProcessorRef.current = scriptProcessor;
            scriptProcessor.onaudioprocess = (e) => {
              if (isMuted) return;
              const inputData = e.inputBuffer.getChannelData(0);
              const base64Data = createBlobFromAudioData(inputData);
              sessionPromise.then(session => {
                session.sendRealtimeInput({ media: { data: base64Data, mimeType: 'audio/pcm;rate=16000' } });
              });
            };
            source.connect(scriptProcessor);
            scriptProcessor.connect(inputCtx.destination);
          },
          onmessage: async (message) => {
            const audioData = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioData) {
              const decodedData = decode(audioData);
              const audioBuffer = await decodeAudioData(decodedData, outputCtx, 24000, 1);
              const source = outputCtx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(outputCtx.destination);
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputCtx.currentTime);
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              sourcesRef.current.add(source);
            }
          },
          onclose: () => stopSession(),
          onerror: () => setStatus(ConnectionStatus.ERROR)
        }
      });
      sessionRef.current = await sessionPromise;
    } catch (err) { setStatus(ConnectionStatus.ERROR); }
  };

  return (
    <div className="min-h-screen flex bg-[#f8fafc] text-[#2c3e50] font-sans selection:bg-[#5fa19f]/20">
      {/* Sidebar - Light Version */}
      <nav className="w-20 lg:w-72 bg-white border-r border-[#e2e8f0] flex flex-col py-8 px-4 shrink-0 z-50 shadow-sm">
        <div className="flex flex-col items-center lg:items-start px-3 mb-12">
          <div className="text-[#5fa19f] mb-2">
            <JobstepLogo className="w-24 h-24 lg:w-32 lg:h-32" />
          </div>
          <div className="hidden lg:block">
            <h1 className="text-2xl font-black tracking-tighter leading-tight uppercase text-[#5fa19f]">
              JOB<span className="text-[#4b7c7a]">STEP</span>
            </h1>
            <p className="text-[9px] font-bold text-zinc-400 uppercase tracking-widest">Digital Hub</p>
          </div>
        </div>
        
        <div className="flex flex-col gap-2 w-full">
          {[
            { id: 'database', label: 'Baza kandidata', icon: Database },
            { id: 'call', label: 'Intervju Terminal', icon: LayoutDashboard },
            { id: 'logs', label: 'Izvještaji', icon: History },
            { id: 'settings', label: 'Postavke & Cloud', icon: Settings }
          ].map((tab) => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id as any)} className={`flex items-center gap-4 px-4 py-3 rounded-xl transition-all duration-300 ${activeTab === tab.id ? 'bg-[#5fa19f] text-white shadow-lg' : 'hover:bg-[#f1f5f9] text-zinc-400'}`}>
              <tab.icon size={20} />
              <span className="hidden lg:block font-semibold text-sm">{tab.label}</span>
            </button>
          ))}
        </div>
        
        <div className="mt-auto p-4 bg-[#f1f5f9] rounded-2xl hidden lg:block border border-[#e2e8f0]">
          <div className="flex items-center gap-3 mb-2">
             <div className="w-2 h-2 bg-[#5fa19f] rounded-full animate-pulse" />
             <span className="text-[10px] font-black uppercase text-[#5fa19f]">Sistem spreman</span>
          </div>
          <p className="text-[10px] text-zinc-400 font-medium italic">Zasnovano na Job-Step.com Intelligence</p>
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        <header className="h-20 border-b border-[#e2e8f0] flex items-center justify-between px-10 bg-white shadow-sm z-40">
           <div className="flex-1 max-w-2xl">
              <div className="relative group">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-[#5fa19f] transition-colors" size={18} />
                <input 
                  type="text" 
                  placeholder="Pretraži kandidate ili vještine..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-[#f8fafc] border border-transparent focus:border-[#5fa19f]/30 focus:bg-white rounded-xl py-2.5 pl-12 pr-4 text-sm outline-none transition-all"
                />
              </div>
           </div>
           
           <div className="flex items-center gap-4 ml-6 relative">
              <button 
                onClick={() => setShowCreateMenu(!showCreateMenu)}
                className="bg-[#5fa19f] hover:bg-[#4b7c7a] text-white px-5 py-2 rounded-lg text-xs font-bold uppercase transition-all shadow-md active:scale-95 flex items-center gap-2"
              >
                <Plus size={16} /> Create
              </button>

              {/* CREATE MENU - Light Version */}
              {showCreateMenu && (
                <div className="absolute top-full right-0 mt-4 w-72 bg-white rounded-2xl shadow-2xl p-2 z-[100] border border-[#e2e8f0] animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="p-4 border-b border-[#f1f5f9] mb-2">
                    <input type="text" placeholder="Traži akciju..." className="w-full bg-[#f8fafc] border border-[#e2e8f0] rounded-lg px-3 py-2 text-[11px] outline-none" />
                  </div>
                  {[
                    { icon: Github, label: 'GitHub Repository' },
                    { icon: Database, label: 'Baza Podataka' },
                    { icon: Layers, label: 'Template' },
                    { icon: HardDrive, label: 'Bucket (Skladište)' },
                    { icon: Code2, label: 'Cloud Funkcija' },
                  ].map((item, idx) => (
                    <button key={idx} className="w-full flex items-center justify-between px-4 py-2.5 rounded-lg text-xs font-semibold text-zinc-500 hover:bg-[#f1f5f9] hover:text-[#5fa19f] transition-all">
                      <div className="flex items-center gap-3">
                        <item.icon size={14} />
                        {item.label}
                      </div>
                      <ChevronRight size={12} className="opacity-30" />
                    </button>
                  ))}
                </div>
              )}
           </div>
        </header>

        <div className="flex-1 overflow-hidden bg-[#f1f5f9]">
          {activeTab === 'database' && (
            <div className="p-8 h-full overflow-y-auto custom-scrollbar">
               <div className="flex items-center gap-3 mb-6">
                  <Filter size={16} className="text-zinc-400" />
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mr-2">Filteri:</span>
                  {(['Svi', 'Novo', 'Intervjuisano'] as const).map(f => (
                    <button 
                      key={f}
                      onClick={() => setStatusFilter(f)}
                      className={`px-4 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-tight transition-all ${
                        statusFilter === f ? 'bg-[#5fa19f] text-white shadow-md' : 'bg-white text-zinc-500 border border-[#e2e8f0] hover:bg-zinc-50'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
               </div>

               <div className="bg-white rounded-2xl border border-[#e2e8f0] overflow-hidden shadow-sm">
                  <table className="w-full">
                     <thead>
                        <tr className="bg-[#f8fafc] text-zinc-400 text-[10px] font-black uppercase tracking-widest border-b border-[#e2e8f0]">
                           <th className="px-8 py-4 text-left">Majstor</th>
                           <th className="px-8 py-4 text-left">Iskustvo</th>
                           <th className="px-8 py-4 text-left">Status</th>
                           <th className="px-8 py-4 text-right">Akcija</th>
                        </tr>
                     </thead>
                     <tbody className="divide-y divide-[#f1f5f9]">
                        {filteredCandidates.map(c => (
                           <tr key={c.id} className="hover:bg-[#f1f5f9]/50 transition-colors group">
                              <td className="px-8 py-6">
                                 <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 bg-[#eef6f6] rounded-lg flex items-center justify-center text-[#5fa19f] group-hover:bg-[#5fa19f] group-hover:text-white transition-all">
                                       <User size={18} />
                                    </div>
                                    <div>
                                       <p className="font-bold text-sm text-[#2c3e50]">{c.name}</p>
                                       <p className="text-[11px] text-zinc-400">{c.phone}</p>
                                    </div>
                                 </div>
                              </td>
                              <td className="px-8 py-6"><p className="text-xs font-semibold text-zinc-600">{c.experience}</p></td>
                              <td className="px-8 py-6"><span className={`px-3 py-1 rounded-md text-[9px] font-black uppercase tracking-widest ${c.status === 'Novo' ? 'bg-[#eef6f6] text-[#5fa19f]' : 'bg-[#e7f3e7] text-[#2d6a4f]'}`}>{c.status}</span></td>
                              <td className="px-8 py-6 text-right">
                                 <button onClick={() => startSession(c)} className="text-[#5fa19f] hover:bg-[#eef6f6] px-4 py-2 rounded-lg text-xs font-bold uppercase border border-[#5fa19f]/20 transition-all ml-auto flex items-center gap-2">
                                    <Phone size={14} /> Pozovi
                                 </button>
                              </td>
                           </tr>
                        ))}
                     </tbody>
                  </table>
               </div>
            </div>
          )}

          {activeTab === 'call' && (
            <div className="p-8 h-full flex flex-col items-center">
               {!selectedCandidate ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-zinc-400">
                     <div className="w-24 h-24 bg-white rounded-3xl flex items-center justify-center mb-6 shadow-sm border border-[#e2e8f0] text-[#5fa19f]"><JobstepLogo className="w-20 h-20 opacity-30" /></div>
                     <p className="font-bold uppercase tracking-widest text-xs">Izaberite kandidata za poziv</p>
                  </div>
               ) : (
                  <div className="w-full max-w-4xl flex-1 flex flex-col bg-white rounded-[32px] border border-[#e2e8f0] shadow-2xl overflow-hidden">
                     <div className="bg-[#5fa19f] p-8 text-white flex items-center justify-between">
                        <div className="flex items-center gap-5">
                           <div className="w-16 h-16 bg-white/20 rounded-2xl flex items-center justify-center border border-white/20"><User size={32} /></div>
                           <div><h3 className="text-2xl font-bold tracking-tight">{selectedCandidate.name}</h3><p className="text-xs font-bold text-white/60 uppercase tracking-widest">Aktivna sesija: Virtualni Agent</p></div>
                        </div>
                        {status === ConnectionStatus.CONNECTED && (
                           <div className="flex gap-1 items-end h-8">
                              {[...Array(10)].map((_, i) => (<div key={i} className="w-1 bg-white rounded-full animate-bounce" style={{ height: `${40 + Math.random() * 60}%`, animationDelay: `${i * 0.1}s` }} />))}
                           </div>
                        )}
                     </div>
                     <div className="flex-1 overflow-y-auto p-10 space-y-6 custom-scrollbar bg-[#f8fafc]">
                        {transcriptions.map((t, i) => (
                           <div key={i} className={`flex ${t.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                              <div className={`max-w-[75%] px-6 py-4 rounded-2xl shadow-sm ${t.role === 'user' ? 'bg-white text-zinc-700 border border-[#e2e8f0]' : 'bg-[#5fa19f] text-white'}`}><p className="text-sm leading-relaxed">{t.text}</p></div>
                           </div>
                        ))}
                     </div>
                     <div className="p-8 bg-white border-t border-[#e2e8f0] flex items-center justify-between">
                        <button onClick={() => setIsMuted(!isMuted)} className={`w-14 h-14 rounded-full flex items-center justify-center transition-all ${isMuted ? 'bg-red-500 text-white' : 'bg-[#f1f5f9] text-zinc-400 hover:bg-[#e2e8f0]'}`}>{isMuted ? <MicOff size={20} /> : <Mic size={20} />}</button>
                        <button onClick={stopSession} className="bg-red-600 hover:bg-red-700 text-white px-10 py-3.5 rounded-xl font-bold uppercase tracking-tighter text-sm flex items-center gap-3 shadow-lg transition-all active:scale-95"><PhoneOff size={20} /> Završi Poziv</button>
                        <div className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">Recruitment v2.8</div>
                     </div>
                  </div>
               )}
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="p-8 h-full overflow-y-auto custom-scrollbar">
               <div className="max-w-6xl mx-auto space-y-8">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                     {/* Hosting sekcija u svijetlom dizajnu */}
                     <div className="bg-white p-8 rounded-3xl border border-[#e2e8f0] shadow-sm space-y-6">
                        <div className="flex items-center gap-4 text-[#2c3e50]"><Rocket className="text-[#5fa19f]" size={28} /><h3 className="text-xl font-extrabold uppercase tracking-tight">Cloud & Hosting</h3></div>
                        <div className="space-y-4">
                           <div className="p-5 bg-[#f8fafc] rounded-2xl border border-[#e2e8f0] hover:border-[#5fa19f] transition-all cursor-pointer">
                              <div className="flex items-center gap-3 mb-2 text-[#5fa19f]"><Github size={18} /><h4 className="font-bold text-sm uppercase">GitHub Deployment</h4></div>
                              <p className="text-xs text-zinc-500 leading-relaxed">Povežite vaš repozitorij za automatski hosting na Firebase mrežu.</p>
                           </div>
                           <div className="p-5 bg-[#f8fafc] rounded-2xl border border-[#e2e8f0] opacity-60">
                              <div className="flex items-center gap-3 mb-2 text-zinc-400"><HardDrive size={18} /><h4 className="font-bold text-sm uppercase">Cloud Bucket</h4></div>
                              <p className="text-xs text-zinc-500 leading-relaxed">Skladištenje dokumenata kandidata (CV, certifikati).</p>
                           </div>
                        </div>
                     </div>

                     <div className="bg-white p-8 rounded-3xl border border-[#e2e8f0] shadow-sm space-y-6">
                        <div className="flex items-center gap-4 text-[#2c3e50]"><Globe className="text-[#5fa19f]" size={28} /><h3 className="text-xl font-extrabold uppercase tracking-tight">Povezivanje Domene</h3></div>
                        <div className="space-y-4">
                           <div>
                              <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Bazna domena</label>
                              <input type="text" placeholder="npr. job-step.com" className="w-full bg-[#f8fafc] border border-[#e2e8f0] rounded-xl px-4 py-3 text-sm focus:border-[#5fa19f] outline-none" />
                           </div>
                           <button className="w-full bg-[#5fa19f] text-white py-3 rounded-xl text-xs font-bold uppercase shadow-md">Verifikuj DNS</button>
                        </div>
                     </div>
                  </div>
               </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default App;
