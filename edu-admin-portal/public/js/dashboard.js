const studentRows = document.querySelector("#student-rows");
const courseList = document.querySelector("#course-list");

function cell(text) {
  const td = document.createElement("td");
  td.textContent = text;
  return td;
}

function statusClass(status) {
  return status === "Enrolled" ? "enrolled" : "leave";
}

async function loadOverview() {
  const response = await fetch("/api/overview");
  if (response.status === 401) {
    window.location.href = "/";
    return;
  }
  const data = await response.json();

  document.querySelector("#admin-label").textContent =
    `${data.admin.name} · ${data.admin.role}`;
  document.querySelector("#welcome-title").textContent =
    `Good day, ${data.admin.name.split(" ")[0]}.`;
  document.querySelector("#stat-students").textContent = data.stats.students;
  document.querySelector("#stat-enrolled").textContent = data.stats.enrolled;
  document.querySelector("#stat-courses").textContent = data.stats.courses;

  studentRows.replaceChildren();
  if (data.students.length === 0) {
    const row = document.createElement("tr");
    const empty = cell("No student records yet.");
    empty.colSpan = 5;
    row.append(empty);
    studentRows.append(row);
  } else {
    for (const student of data.students) {
      const row = document.createElement("tr");
      const status = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status ${statusClass(student.status)}`;
      badge.textContent = student.status;
      status.append(badge);
      row.append(
        cell(student.studentNo),
        cell(student.fullName),
        cell(student.program),
        cell(String(student.yearLevel)),
        status
      );
      studentRows.append(row);
    }
  }

  courseList.replaceChildren();
  for (const course of data.courses) {
    const item = document.createElement("li");
    const title = document.createElement("strong");
    const meta = document.createElement("span");
    title.textContent = course.title;
    meta.textContent = `${course.code} · ${course.units} units`;
    item.append(title, meta);
    courseList.append(item);
  }
}

document.querySelector("#logout-button").addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  window.location.href = "/";
});

loadOverview();
