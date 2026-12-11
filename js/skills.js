// Finds skills in a GitHub repo (its languages, topics and README) and builds
// "learn more" links. Everything runs in the browser; nothing is sent anywhere.
//
// Each entry: [display name, regex to find it in a README (or null to only take
// it from GitHub's language list), official learning page].
const SKILLS = [
  // Languages
  ["Python", /\bpython\b/i, "https://docs.python.org/3/tutorial/"],
  ["JavaScript", /\bjavascript\b|\bnode\.?js\b/i, "https://developer.mozilla.org/en-US/docs/Learn/JavaScript"],
  ["TypeScript", /\btypescript\b/i, "https://www.typescriptlang.org/docs/"],
  ["Java", null, "https://dev.java/learn/"],
  ["C", null, "https://en.cppreference.com/w/c"],
  ["C++", /\bc\+\+/i, "https://www.learncpp.com/"],
  ["C#", /\bc#/i, "https://learn.microsoft.com/en-us/dotnet/csharp/"],
  ["Go", /\bgolang\b/i, "https://go.dev/learn/"],
  ["Rust", /\brust\b/i, "https://www.rust-lang.org/learn"],
  ["Kotlin", /\bkotlin\b/i, "https://kotlinlang.org/docs/getting-started.html"],
  ["Swift", /\bswift(ui)?\b/i, "https://developer.apple.com/swift/resources/"],
  ["Ruby", /\bruby\b/i, "https://www.ruby-lang.org/en/documentation/"],
  ["PHP", /\bphp\b/i, "https://www.php.net/manual/en/getting-started.php"],
  ["R", null, "https://www.r-project.org/other-docs.html"],
  ["MATLAB", /\bmatlab\b/i, "https://matlabacademy.mathworks.com/"],
  ["Julia", /\bjulia\b/i, "https://julialang.org/learning/"],
  ["SQL", /\bsql\b|\bpostgres(ql)?\b|\bmysql\b|\bsqlite\b/i, "https://www.postgresql.org/docs/current/tutorial.html"],
  ["Bash", /\bbash\b|\bshell script/i, "https://www.gnu.org/software/bash/manual/"],
  ["HTML", null, "https://developer.mozilla.org/en-US/docs/Learn/HTML"],
  ["CSS", /\btailwind\b|\bscss\b|\bsass\b/i, "https://developer.mozilla.org/en-US/docs/Learn/CSS"],
  ["Jupyter Notebook", /\bjupyter\b/i, "https://docs.jupyter.org/en/latest/"],
  ["Verilog", /\bverilog\b|\bsystemverilog\b/i, "https://www.chipverify.com/tutorials/verilog"],
  ["VHDL", /\bvhdl\b/i, "https://vhdlwhiz.com/basic-vhdl-tutorials/"],
  ["Arduino", /\barduino\b/i, "https://docs.arduino.cc/learn/"],
  // Web and apps
  ["React", /\breact(\.js)?\b|\bnext\.?js\b/i, "https://react.dev/learn"],
  ["Vue", /\bvue(\.js)?\b|\bnuxt\b/i, "https://vuejs.org/guide/introduction.html"],
  ["Angular", /\bangular\b/i, "https://angular.dev/tutorials"],
  ["Svelte", /\bsvelte(kit)?\b/i, "https://svelte.dev/tutorial"],
  ["Node.js", /\bnode\.?js\b|\bexpress(\.js)?\b/i, "https://nodejs.org/en/learn"],
  ["Django", /\bdjango\b/i, "https://docs.djangoproject.com/en/stable/intro/"],
  ["Flask", /\bflask\b/i, "https://flask.palletsprojects.com/en/stable/tutorial/"],
  ["FastAPI", /\bfastapi\b/i, "https://fastapi.tiangolo.com/tutorial/"],
  ["REST APIs", /\brest(ful)? api\b/i, "https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview"],
  ["GraphQL", /\bgraphql\b/i, "https://graphql.org/learn/"],
  ["Firebase", /\bfirebase\b|\bfirestore\b/i, "https://firebase.google.com/docs/web/setup"],
  ["Flutter", /\bflutter\b/i, "https://docs.flutter.dev/get-started"],
  ["React Native", /\breact native\b|\bexpo\b/i, "https://reactnative.dev/docs/getting-started"],
  ["Streamlit", /\bstreamlit\b/i, "https://docs.streamlit.io/get-started"],
  // Data and ML
  ["PyTorch", /\bpytorch\b|\btorch\b/i, "https://pytorch.org/tutorials/"],
  ["TensorFlow", /\btensorflow\b|\bkeras\b/i, "https://www.tensorflow.org/tutorials"],
  ["scikit-learn", /\bscikit-learn\b|\bsklearn\b/i, "https://scikit-learn.org/stable/getting_started.html"],
  ["pandas", /\bpandas\b/i, "https://pandas.pydata.org/docs/getting_started/"],
  ["NumPy", /\bnumpy\b/i, "https://numpy.org/learn/"],
  ["Matplotlib", /\bmatplotlib\b|\bseaborn\b/i, "https://matplotlib.org/stable/tutorials/"],
  ["OpenCV", /\bopencv\b|\bcv2\b/i, "https://docs.opencv.org/4.x/d9/df8/tutorial_root.html"],
  ["Computer vision", /\bcomputer vision\b|\bobject detection\b|\byolo(v\d+)?\b|\bimage segmentation\b/i, "https://www.coursera.org/search?query=computer%20vision"],
  ["Machine learning", /\bmachine learning\b|\bdeep learning\b|\bneural net/i, "https://developers.google.com/machine-learning/crash-course"],
  ["LLMs", /\bllms?\b|\blarge language model|\bgpt\b|\bclaude\b|\banthropic\b|\bopenai\b|\blangchain\b/i, "https://docs.claude.com/en/docs/get-started"],
  ["Hugging Face", /\bhugging ?face\b|\btransformers\b/i, "https://huggingface.co/learn"],
  ["Reinforcement learning", /\breinforcement learning\b|\bgymnasium\b|\bopenai gym\b/i, "https://spinningup.openai.com/en/latest/"],
  ["Data analysis", /\bdata analysis\b|\bexploratory data\b|\bEDA\b/, "https://www.kaggle.com/learn"],
  ["Tableau", /\btableau\b/i, "https://www.tableau.com/learn/training"],
  ["Power BI", /\bpower ?bi\b/i, "https://learn.microsoft.com/en-us/training/powerplatform/power-bi"],
  ["Excel", /\bmicrosoft excel\b|\bexcel (vba|macros?|spreadsheets?)\b/i, "https://support.microsoft.com/en-us/excel"],
  // Robotics and hardware
  ["ROS", /\bros2?\b|\brobot operating system\b/i, "https://docs.ros.org/en/rolling/Tutorials.html"],
  ["Gazebo", /\bgazebo\b/i, "https://gazebosim.org/docs"],
  ["Isaac Sim", /\bisaac ?(sim|lab|gym)\b/i, "https://docs.isaacsim.omniverse.nvidia.com/"],
  ["MuJoCo", /\bmujoco\b/i, "https://mujoco.readthedocs.io/en/stable/overview.html"],
  ["SLAM", /\bslam\b/i, "https://www.coursera.org/search?query=SLAM%20robotics"],
  ["Motion planning", /\bmotion planning\b|\bpath planning\b|\bmoveit\b/i, "https://moveit.picknik.ai/main/index.html"],
  ["Control systems", /\bpid control|\bcontrol systems?\b|\bmpc\b|\bkalman\b/i, "https://ctms.engin.umich.edu/CTMS/"],
  ["Embedded systems", /\bembedded\b|\bfirmware\b|\bstm32\b|\besp32\b|\bmicrocontroller/i, "https://www.coursera.org/search?query=embedded%20systems"],
  ["Raspberry Pi", /\braspberry ?pi\b/i, "https://www.raspberrypi.com/documentation/"],
  ["CAN bus", /\bcan ?bus\b/i, "https://www.csselectronics.com/pages/can-bus-simple-intro-tutorial"],
  ["CAD", /\bcad\b|\bsolidworks\b|\bfusion ?360\b|\bonshape\b/i, "https://www.autodesk.com/learn"],
  ["SolidWorks", /\bsolidworks\b/i, "https://www.solidworks.com/support/training"],
  ["Simulink", /\bsimulink\b/i, "https://matlabacademy.mathworks.com/details/simulink-onramp/simulink"],
  ["3D printing", /\b3d print/i, "https://www.prusa3d.com/page/3d-printing-handbook_256735/"],
  // Cloud and tooling
  ["Git", /\bgit\b/i, "https://git-scm.com/book/en/v2"],
  ["Docker", /\bdocker\b/i, "https://docs.docker.com/get-started/"],
  ["Kubernetes", /\bkubernetes\b|\bk8s\b/i, "https://kubernetes.io/docs/tutorials/"],
  ["AWS", /\baws\b|\bamazon web services\b|\baws lambda\b/i, "https://aws.amazon.com/training/"],
  ["Google Cloud", /\bgoogle cloud\b|\bgcp\b|\bbigquery\b/i, "https://cloud.google.com/learn/training"],
  ["Azure", /\bazure\b/i, "https://learn.microsoft.com/en-us/training/azure/"],
  ["CI/CD", /\bci\/cd\b|\bgithub actions\b|\bcontinuous integration\b/i, "https://docs.github.com/en/actions/get-started"],
  ["Linux", /\blinux\b|\bubuntu\b/i, "https://linuxjourney.com/"],
  ["Testing", /\bpytest\b|\bunit tests?\b|\bjest\b|\bplaywright\b|\bcypress\b/i, "https://docs.pytest.org/en/stable/getting-started.html"],
];

const BY_NAME = new Map(SKILLS.map(([name, , url]) => [name.toLowerCase(), url]));

// GitHub's language names that differ from ours.
const LANGUAGE_ALIASES = { shell: "Bash", "c++": "C++", "jupyter notebook": "Jupyter Notebook", systemverilog: "Verilog", scss: "CSS" };

function canonical(name) {
  const key = String(name).toLowerCase();
  if (LANGUAGE_ALIASES[key]) return LANGUAGE_ALIASES[key];
  const hit = SKILLS.find(([n]) => n.toLowerCase() === key);
  return hit ? hit[0] : null;
}

// Languages that are rarely a skill worth listing on a resume.
const SKIP_LANGUAGES = new Set(["makefile", "cmake", "dockerfile", "batchfile", "powershell", "procfile", "nix"]);

/**
 * @param {{language?:string, languages?:string[], topics?:string[], readme?:string, description?:string}} repo
 * @returns {string[]} skill names, most certain first
 */
export function detectSkills(repo) {
  const found = new Set();
  const langs = repo.languages?.length ? repo.languages : repo.language ? [repo.language] : [];
  for (const l of langs) {
    if (SKIP_LANGUAGES.has(String(l).toLowerCase())) continue;
    found.add(canonical(l) || String(l).slice(0, 40));
  }
  for (const t of repo.topics || []) {
    const c = canonical(t.replace(/-/g, " ")) || canonical(t);
    if (c) found.add(c);
  }
  const text = `${repo.description || ""}\n${repo.readme || ""}`;
  for (const [name, re] of SKILLS) if (re && re.test(text)) found.add(name);
  return [...found].slice(0, 20);
}

/** An official tutorial for skills we know, or a web search for the rest. */
export function learnMoreUrl(skill) {
  const known = BY_NAME.get(String(skill).toLowerCase()) || BY_NAME.get(String(canonical(skill)).toLowerCase());
  if (known) return known;
  // e.g. "ROS 2" or "PyTorch Lightning": use the page for the skill it mentions.
  const mentioned = SKILLS.find(([, re]) => re && re.test(String(skill)));
  if (mentioned) return mentioned[2];
  return `https://www.google.com/search?q=${encodeURIComponent(`learn ${String(skill).slice(0, 120)} tutorial`)}`;
}

/** A free course search for a skill or job requirement. */
export function courseSearchUrl(skill) {
  return `https://www.coursera.org/search?query=${encodeURIComponent(String(skill).slice(0, 120))}`;
}
