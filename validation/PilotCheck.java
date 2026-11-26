import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.omg.sysml.interactive.SysMLInteractive;
import org.eclipse.xtext.validation.Issue;

// Read-only adapter to the official Pilot Implementation public API.
// stdout is JSON-lines; the caller retains stderr and the release identity.
public class PilotCheck {
    static String quote(String value) {
        if (value == null) return "null";
        StringBuilder out = new StringBuilder("\"");
        for (char c : value.toCharArray()) {
            if (c == '\\' || c == '"') out.append('\\').append(c);
            else if (c < 32) out.append(String.format("\\u%04x", (int)c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
    public static void main(String[] args) throws Exception {
        if (args.length < 2) throw new IllegalArgumentException("library directory and model files required");
        SysMLInteractive checker = SysMLInteractive.createInstance();
        checker.loadLibrary(args[0]);
        for (int i=1; i<args.length; i++) {
            checker.next(SysMLInteractive.SYSML_EXTENSION);
            try {
                checker.parse(Files.readString(Path.of(args[i]), StandardCharsets.UTF_8));
                List<Issue> issues = checker.validate();
                StringBuilder out = new StringBuilder("{\"file\":").append(quote(args[i])).append(",\"issues\":[");
                for (int j=0; j<issues.size(); j++) {
                    Issue issue = issues.get(j);
                    if (j>0) out.append(',');
                    out.append("{\"severity\":").append(quote(issue.getSeverity().toString()))
                       .append(",\"line\":").append(issue.getLineNumber())
                       .append(",\"code\":").append(quote(issue.getCode()))
                       .append(",\"message\":").append(quote(issue.getMessage())).append('}');
                }
                System.out.println(out.append("]}"));
            } finally {
                checker.removeResource();
            }
        }
    }
}
